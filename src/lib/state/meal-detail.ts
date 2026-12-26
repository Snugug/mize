/**
 * Pure meal-entry resolution and mutation helpers keyed by composite
 * `recipeEntryKey(recipeId, variantId)` so multiple variants of the same recipe
 * coexist cleanly in MealDetailView, MealRail, PrepPlan, and MealShopSection.
 */
import {
  materializeMealCheckedKeys,
  recomputeMealSummaryCheckedKeys,
  sanitizeKeysForRecipe,
  type LinkedShopItem,
} from '$lib/grocery';
import { splitProcedureLines } from '$lib/nlp';
import { pruneMealPlan } from '$lib/planner';
import {
  resolveRecipeWithSubRecipes,
  type ResolvedRecipeWithSubRecipes,
} from '$lib/recipe/sub-recipes';
import { recipeEntryKey, resolveRecipeVariant } from '$lib/recipe/variants';
import { cleanExcludedOptionalIds } from '$lib/state/cookbook-prune';
import { countValidDoneLines } from '$lib/state/meal-sessions.svelte';
import type {
  CookSessionRecord,
  MealRecipeEntry,
  MealRecord,
  RecipeRecord,
} from '$lib/types';
import type { MealDishItem } from '$components/meal/MealRailDishes.svelte';

export interface ResolvedMealItem {
  entry: MealRecipeEntry;
  entryKey: string;
  baseRecipe: RecipeRecord;
  resolved: ResolvedRecipeWithSubRecipes;
}

export function resolveMealItems(
  meal: MealRecord | undefined,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): ResolvedMealItem[] {
  if (!meal) return [];
  const out: ResolvedMealItem[] = [];
  for (const entry of meal.items) {
    const baseRecipe = recipeMap.get(entry.recipeId);
    if (!baseRecipe) continue;
    const resolved = resolveRecipeWithSubRecipes(baseRecipe, recipeMap, {
      variantId: entry.variantId,
      parentScale: entry.scale,
      excludedOptionalGroupIds: entry.excludedOptionalGroupIds,
    });
    // Skip stale/deleted variant references rather than aliasing onto base
    if (!resolved.variantFound) continue;
    out.push({
      entry,
      entryKey: recipeEntryKey(entry.recipeId, entry.variantId),
      baseRecipe,
      resolved,
    });
  }
  return out;
}

export function buildResolvedRecipeMap(
  items: readonly ResolvedMealItem[],
): Map<string, RecipeRecord> {
  return new Map(items.map((item) => [item.entryKey, item.resolved.activeRecipe]));
}

export function buildMealDishItems(
  items: readonly ResolvedMealItem[],
  sessionsByEntryKey: Record<string, CookSessionRecord>,
): MealDishItem[] {
  return items.map(({ entryKey, resolved }) => {
    const totalSteps = resolved.activeRecipe.groups.reduce(
      (sum, g) => sum + splitProcedureLines(g.procedure).length,
      0,
    );
    return {
      recipeId: entryKey,
      name: resolved.displayName,
      doneSteps: Math.min(
        countValidDoneLines(resolved.activeRecipe, sessionsByEntryKey[entryKey]),
        totalSteps,
      ),
      totalSteps,
    };
  });
}

export function collectTargetEntryKeys(item: LinkedShopItem): Set<string> {
  const targetRefs = item.checked ? item.contributorRefs : item.uncheckedRefs;
  const keys = new Set<string>();
  for (const ref of targetRefs) {
    if (ref.kind === 'meal-recipe') {
      keys.add(ref.entryKey);
    }
  }
  return keys;
}

export function toggleMealEntry(
  meal: MealRecord,
  recipeId: string,
  variantId: string | undefined,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
  allRecipes: RecipeRecord[],
): MealRecord {
  const materialized = materializeMealCheckedKeys(meal, recipeMap);
  const targetKey = recipeEntryKey(recipeId, variantId);
  const exists = materialized.items.some(
    (i) => recipeEntryKey(i.recipeId, i.variantId) === targetKey,
  );

  if (exists) {
    materialized.items = materialized.items.filter(
      (i) => recipeEntryKey(i.recipeId, i.variantId) !== targetKey,
    );
  } else {
    const base = recipeMap.get(recipeId);
    if (!base) return materialized;
    if (variantId && !base.variants?.some((v) => v.id === variantId)) {
      return materialized;
    }
    materialized.items = [
      ...materialized.items,
      {
        recipeId,
        ...(variantId ? { variantId } : {}),
        scale: 1,
        addedAt: Date.now(),
        checkedShopKeys: [],
      },
    ];
  }

  const next = exists ? pruneMealPlan(materialized, allRecipes) : materialized;
  next.checkedShopKeys = recomputeMealSummaryCheckedKeys(next, recipeMap);
  return next;
}

export function setMealEntryScale(
  meal: MealRecord,
  entryKey: string,
  scale: number,
): MealRecord {
  return {
    ...meal,
    items: meal.items.map((item) =>
      recipeEntryKey(item.recipeId, item.variantId) === entryKey
        ? { ...item, scale }
        : item,
    ),
  };
}

export function setMealEntryExcludedOptionals(
  meal: MealRecord,
  entryKey: string,
  excludedIds: readonly string[],
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): MealRecord {
  const materialized = materializeMealCheckedKeys(meal, recipeMap);
  materialized.items = materialized.items.map((item) => {
    if (recipeEntryKey(item.recipeId, item.variantId) !== entryKey) {
      return item;
    }
    const base = recipeMap.get(item.recipeId);
    if (!base) return item;
    const baseResolved = resolveRecipeVariant(base, item.variantId);
    if (item.variantId && !baseResolved.variant) return item;

    const cleanExcluded = cleanExcludedOptionalIds(
      baseResolved.allGroups,
      excludedIds,
    );
    const activeRecipe = resolveRecipeWithSubRecipes(base, recipeMap, {
      variantId: item.variantId,
      excludedOptionalGroupIds: cleanExcluded,
    }).activeRecipe;
    const nextChecked = sanitizeKeysForRecipe(
      item.checkedShopKeys ?? [],
      activeRecipe,
    );

    const updated: MealRecipeEntry = {
      ...item,
      checkedShopKeys: nextChecked,
    };
    if (cleanExcluded.length > 0) {
      updated.excludedOptionalGroupIds = cleanExcluded;
    } else {
      delete updated.excludedOptionalGroupIds;
    }
    return updated;
  });

  materialized.checkedShopKeys = recomputeMealSummaryCheckedKeys(
    materialized,
    recipeMap,
  );
  return materialized;
}
