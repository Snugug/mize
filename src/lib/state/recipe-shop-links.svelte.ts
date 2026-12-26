/**
 * Recipe-side live shop checkmark linking across standalone Global Grocery entries,
 * included Meals (with per-key fallback for optional-step differences), and local sessions.
 */
import {
  applyMealShopReset,
  applyMealShopToggle,
  getMealEntryCheckedKeys,
  getRecipeCanonicalKeys,
} from '$lib/grocery';
import { resolveRecipeWithSubRecipes } from '$lib/recipe/sub-recipes';
import { recipeEntryKey } from '$lib/recipe/variants';
import {
  cookbook,
  ensureCookbookLoaded,
  saveGrocery,
  saveMeal,
} from '$lib/state/cookbook.svelte';
import { mirrorRecipeSession } from '$lib/state/recipe-session-queue';
import type { MealRecord, RecipeRecord } from '$lib/types';

export interface RecipeShopLinkOptions {
  variantId?: string;
  excludedOptionalGroupIds?: readonly string[];
}

function getRecipeMap(): Map<string, RecipeRecord> {
  return new Map(cookbook.recipes.map((r) => [r.id, r]));
}

export function getIncludedMealsForRecipe(
  recipeId: string,
  variantId?: string,
): MealRecord[] {
  const targetKey = recipeEntryKey(recipeId, variantId);
  return cookbook.meals.filter(
    (m) =>
      m.includeInGroceryList &&
      m.items.some((i) => recipeEntryKey(i.recipeId, i.variantId) === targetKey),
  );
}

export function getRecipeShopCheckedKeys(
  recipeId: string,
  localCheckedKeys: readonly string[],
  options?: RecipeShopLinkOptions,
): { linked: boolean; checkedKeys: string[]; linkedKeys: ReadonlySet<string> } {
  const targetKey = recipeEntryKey(recipeId, options?.variantId);
  const recipeMap = getRecipeMap();
  const base = recipeMap.get(recipeId);

  const standalone = cookbook.grocery.recipes.find(
    (r) => recipeEntryKey(r.recipeId, r.variantId) === targetKey,
  );
  if (standalone) {
    const resolved = base
      ? resolveRecipeWithSubRecipes(base, recipeMap, {
          variantId: standalone.variantId,
          excludedOptionalGroupIds: standalone.excludedOptionalGroupIds,
        })
      : undefined;
    const linkedKeys =
      resolved && resolved.variantFound
        ? getRecipeCanonicalKeys(resolved.activeRecipe)
        : new Set<string>();
    return {
      linked: true,
      checkedKeys: [...(standalone.checkedShopKeys ?? [])],
      linkedKeys,
    };
  }

  const includedMeals = getIncludedMealsForRecipe(recipeId, options?.variantId);
  if (includedMeals.length === 0) {
    return {
      linked: false,
      checkedKeys: [...localCheckedKeys],
      linkedKeys: new Set<string>(),
    };
  }

  if (!base) {
    return { linked: true, checkedKeys: [], linkedKeys: new Set<string>() };
  }

  const localResolved = resolveRecipeWithSubRecipes(base, recipeMap, {
    variantId: options?.variantId,
    excludedOptionalGroupIds: options?.excludedOptionalGroupIds,
  });
  if (!localResolved.variantFound) {
    return { linked: true, checkedKeys: [], linkedKeys: new Set<string>() };
  }

  const localKeys = [...getRecipeCanonicalKeys(localResolved.activeRecipe)];
  const mealInfos = includedMeals
    .map((m) => {
      const entry = m.items.find(
        (i) => recipeEntryKey(i.recipeId, i.variantId) === targetKey,
      );
      if (!entry) return null;
      const resolved = resolveRecipeWithSubRecipes(base, recipeMap, {
        variantId: entry.variantId,
        excludedOptionalGroupIds: entry.excludedOptionalGroupIds,
      });
      if (!resolved.variantFound) return null;
      return {
        activeKeys: getRecipeCanonicalKeys(resolved.activeRecipe),
        checkedSet: new Set(
          getMealEntryCheckedKeys(m, entry, resolved.activeRecipe),
        ),
      };
    })
    .filter(
      (info): info is { activeKeys: Set<string>; checkedSet: Set<string> } =>
        info !== null,
    );

  const localCheckedSet = new Set(localCheckedKeys);
  const linkedKeys = new Set<string>();
  const checkedKeys: string[] = [];

  for (const key of localKeys) {
    const contributors = mealInfos.filter((info) => info.activeKeys.has(key));
    if (contributors.length > 0) {
      linkedKeys.add(key);
      if (contributors.every((info) => info.checkedSet.has(key))) {
        checkedKeys.push(key);
      }
    } else if (localCheckedSet.has(key)) {
      checkedKeys.push(key);
    }
  }

  return { linked: true, checkedKeys, linkedKeys };
}

export async function toggleRecipeShopKey(
  recipeId: string,
  key: string,
  scale: number,
  options?: RecipeShopLinkOptions,
): Promise<string[]> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const targetKey = recipeEntryKey(recipeId, options?.variantId);
  const recipeMap = getRecipeMap();
  const base = recipeMap.get(recipeId);
  const standalone = cookbook.grocery.recipes.find(
    (r) => recipeEntryKey(r.recipeId, r.variantId) === targetKey,
  );

  if (standalone) {
    const copy = structuredClone($state.snapshot(cookbook.grocery));
    const entry = copy.recipes.find(
      (r) => recipeEntryKey(r.recipeId, r.variantId) === targetKey,
    );
    if (!entry) return [];
    const current = entry.checkedShopKeys ?? [];
    const nextKeys = current.includes(key)
      ? current.filter((k) => k !== key)
      : [...current, key];
    entry.checkedShopKeys = nextKeys;
    await Promise.all([
      saveGrocery(copy),
      mirrorRecipeSession(targetKey, { scale, checkedShopKeys: nextKeys }),
    ]);
    return nextKeys;
  }

  const includedMeals = getIncludedMealsForRecipe(recipeId, options?.variantId);
  if (includedMeals.length === 0 || !base) return [];

  const contributingMeals = includedMeals.filter((m) => {
    const entry = m.items.find(
      (i) => recipeEntryKey(i.recipeId, i.variantId) === targetKey,
    );
    if (!entry) return false;
    const resolved = resolveRecipeWithSubRecipes(base, recipeMap, {
      variantId: entry.variantId,
      excludedOptionalGroupIds: entry.excludedOptionalGroupIds,
    });
    if (!resolved.variantFound) return false;
    return getRecipeCanonicalKeys(resolved.activeRecipe).has(key);
  });
  if (contributingMeals.length === 0) return [];

  const allChecked = contributingMeals.every((m) => {
    const entry = m.items.find(
      (i) => recipeEntryKey(i.recipeId, i.variantId) === targetKey,
    );
    if (!entry) return false;
    const resolved = resolveRecipeWithSubRecipes(base, recipeMap, {
      variantId: entry.variantId,
      excludedOptionalGroupIds: entry.excludedOptionalGroupIds,
    });
    return getMealEntryCheckedKeys(m, entry, resolved.activeRecipe).includes(
      key,
    );
  });
  const targetSet = new Set([targetKey]);

  await Promise.all(
    contributingMeals.map((meal) =>
      saveMeal(
        applyMealShopToggle(
          structuredClone($state.snapshot(meal)),
          key,
          targetSet,
          !allChecked,
          recipeMap,
        ),
      ),
    ),
  );

  return getRecipeShopCheckedKeys(recipeId, [], options).checkedKeys;
}

export async function resetRecipeShopKeys(
  recipeId: string,
  scale: number,
  options?: RecipeShopLinkOptions,
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const targetKey = recipeEntryKey(recipeId, options?.variantId);
  const standalone = cookbook.grocery.recipes.find(
    (r) => recipeEntryKey(r.recipeId, r.variantId) === targetKey,
  );
  if (standalone) {
    if ((standalone.checkedShopKeys?.length ?? 0) === 0) return;
    const copy = structuredClone($state.snapshot(cookbook.grocery));
    const entry = copy.recipes.find(
      (r) => recipeEntryKey(r.recipeId, r.variantId) === targetKey,
    );
    if (entry) entry.checkedShopKeys = [];
    await Promise.all([
      saveGrocery(copy),
      mirrorRecipeSession(targetKey, { scale, checkedShopKeys: [] }),
    ]);
    return;
  }

  const includedMeals = getIncludedMealsForRecipe(recipeId, options?.variantId);
  if (includedMeals.length === 0) return;
  const recipeMap = getRecipeMap();
  const targetSet = new Set([targetKey]);

  await Promise.all(
    includedMeals.map((meal) =>
      saveMeal(
        applyMealShopReset(
          structuredClone($state.snapshot(meal)),
          targetSet,
          recipeMap,
        ),
      ),
    ),
  );
}
