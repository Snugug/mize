/**
 * Per-source contribution builders and partial-check remaining aggregation.
 */
import { aggregateIngredients } from '$lib/nlp/aggregate';
import { parseIngredientLine } from '$lib/nlp/ingredients';
import { resolveRecipeWithSubRecipes } from '$lib/recipe/sub-recipes';
import { recipeEntryKey } from '$lib/recipe/variants';
import type {
  AggregatedIngredient,
  GroceryListRecord,
  IngredientItem,
  MealRecord,
  RecipeRecord,
} from '$lib/types';
import { sortShopItems } from './filters';
import { getIngredientKey, getMealEntryCheckedKeys } from './model';

export type GrocerySourceRef =
  | { kind: 'meal-recipe'; mealId: string; entryKey: string }
  | { kind: 'standalone-recipe'; entryKey: string }
  | { kind: 'extra' };

export interface GroceryContribution {
  ref: GrocerySourceRef;
  mealId?: string;
  mealName?: string;
  entryKey?: string;
  recipeId?: string;
  recipeName?: string;
  isExtra?: boolean;
  sourceLabel: string;
  scale: number;
  ingredients: IngredientItem[];
  checkedShopKeys: string[];
}

export interface LinkedShopItem extends AggregatedIngredient {
  checked: boolean;
  partial: boolean;
  checkedSources: string[];
  contributorRefs: GrocerySourceRef[];
  uncheckedRefs: GrocerySourceRef[];
}

/**
 * Resolve extra ingredients including any legacy plain-text manualItems seamlessly.
 */
export function resolveExtraIngredients(grocery: GroceryListRecord): {
  ingredients: IngredientItem[];
  checkedShopKeys: string[];
} {
  const base = grocery.extraIngredients ?? [];
  const checked = new Set(grocery.extraCheckedShopKeys ?? []);
  const items: IngredientItem[] = [...base];

  for (const legacy of grocery.manualItems ?? []) {
    const parsed = parseIngredientLine(legacy.text, legacy.id);
    if (!parsed.canonicalKey) continue;
    items.push(parsed);
    if (legacy.checked) checked.add(parsed.canonicalKey);
  }

  return { ingredients: items, checkedShopKeys: [...checked] };
}

export function buildMealContributions(
  meal: MealRecord,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): GroceryContribution[] {
  const out: GroceryContribution[] = [];
  for (const entry of meal.items) {
    const base = recipeMap.get(entry.recipeId);
    if (!base) continue;
    const resolved = resolveRecipeWithSubRecipes(base, recipeMap, {
      variantId: entry.variantId,
      excludedOptionalGroupIds: entry.excludedOptionalGroupIds,
    });
    if (!resolved.variantFound) continue;
    const entryKey = recipeEntryKey(entry.recipeId, entry.variantId);
    out.push({
      ref: { kind: 'meal-recipe', mealId: meal.id, entryKey },
      mealId: meal.id,
      mealName: meal.name,
      entryKey,
      recipeId: base.id,
      recipeName: resolved.displayName,
      sourceLabel: resolved.displayName,
      scale: entry.scale,
      ingredients: resolved.activeRecipe.groups.flatMap((g) => g.ingredients),
      checkedShopKeys: getMealEntryCheckedKeys(meal, entry, resolved.activeRecipe),
    });
  }
  return out;
}

export function buildGlobalContributions(
  meals: readonly MealRecord[],
  grocery: GroceryListRecord,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): GroceryContribution[] {
  const out: GroceryContribution[] = [];

  for (const meal of meals) {
    if (!meal.includeInGroceryList) continue;
    for (const entry of meal.items) {
      const base = recipeMap.get(entry.recipeId);
      if (!base) continue;
      const resolved = resolveRecipeWithSubRecipes(base, recipeMap, {
        variantId: entry.variantId,
        excludedOptionalGroupIds: entry.excludedOptionalGroupIds,
      });
      if (!resolved.variantFound) continue;
      const entryKey = recipeEntryKey(entry.recipeId, entry.variantId);
      out.push({
        ref: { kind: 'meal-recipe', mealId: meal.id, entryKey },
        mealId: meal.id,
        mealName: meal.name,
        entryKey,
        recipeId: base.id,
        recipeName: resolved.displayName,
        sourceLabel: `${resolved.displayName} (${meal.name})`,
        scale: entry.scale,
        ingredients: resolved.activeRecipe.groups.flatMap((g) => g.ingredients),
        checkedShopKeys: getMealEntryCheckedKeys(
          meal,
          entry,
          resolved.activeRecipe,
        ),
      });
    }
  }

  for (const entry of grocery.recipes) {
    const base = recipeMap.get(entry.recipeId);
    if (!base) continue;
    const resolved = resolveRecipeWithSubRecipes(base, recipeMap, {
      variantId: entry.variantId,
      excludedOptionalGroupIds: entry.excludedOptionalGroupIds,
    });
    if (!resolved.variantFound) continue;
    const entryKey = recipeEntryKey(entry.recipeId, entry.variantId);
    out.push({
      ref: { kind: 'standalone-recipe', entryKey },
      entryKey,
      recipeId: base.id,
      recipeName: resolved.displayName,
      sourceLabel: resolved.displayName,
      scale: entry.scale,
      ingredients: resolved.activeRecipe.groups.flatMap((g) => g.ingredients),
      checkedShopKeys: entry.checkedShopKeys ?? [],
    });
  }

  const extra = resolveExtraIngredients(grocery);
  if (extra.ingredients.length > 0) {
    out.push({
      ref: { kind: 'extra' },
      isExtra: true,
      sourceLabel: 'Added',
      scale: 1,
      ingredients: extra.ingredients,
      checkedShopKeys: extra.checkedShopKeys,
    });
  }

  return out;
}

export function buildLinkedShopItems(
  contributions: readonly GroceryContribution[],
): LinkedShopItem[] {
  if (contributions.length === 0) return [];

  const baseRows = aggregateIngredients(
    contributions.map((c) => ({
      recipeName: c.sourceLabel,
      scale: c.scale,
      ingredients: c.ingredients,
    })),
  );

  const contributorsByKey = new Map<string, GroceryContribution[]>();
  for (const c of contributions) {
    const seen = new Set<string>();
    for (const item of c.ingredients) {
      const key = getIngredientKey(item);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const list = contributorsByKey.get(key);
      if (list) list.push(c);
      else contributorsByKey.set(key, [c]);
    }
  }

  const results: LinkedShopItem[] = baseRows.map((row) => {
    const contributors = contributorsByKey.get(row.canonicalKey) ?? [];
    const checkedContribs: GroceryContribution[] = [];
    const uncheckedContribs: GroceryContribution[] = [];

    for (const c of contributors) {
      if (c.checkedShopKeys.includes(row.canonicalKey)) {
        checkedContribs.push(c);
      } else {
        uncheckedContribs.push(c);
      }
    }

    const contributorRefs = contributors.map((c) => c.ref);
    const uncheckedRefs = uncheckedContribs.map((c) => c.ref);

    if (uncheckedContribs.length === 0) {
      return {
        ...row,
        checked: true,
        partial: false,
        checkedSources: [],
        contributorRefs,
        uncheckedRefs: [],
      };
    }

    if (checkedContribs.length === 0) {
      return {
        ...row,
        checked: false,
        partial: false,
        checkedSources: [],
        contributorRefs,
        uncheckedRefs,
      };
    }

    const remaining = aggregateIngredients(
      uncheckedContribs.map((c) => ({
        recipeName: c.sourceLabel,
        scale: c.scale,
        ingredients: c.ingredients.filter(
          (ing) => getIngredientKey(ing) === row.canonicalKey,
        ),
      })),
    ).find((r) => r.canonicalKey === row.canonicalKey);

    const checkedSources = [
      ...new Set(checkedContribs.map((c) => c.sourceLabel)),
    ];

    return {
      ...(remaining ?? row),
      checked: false,
      partial: true,
      checkedSources,
      contributorRefs,
      uncheckedRefs,
    };
  });

  return sortShopItems(results);
}
