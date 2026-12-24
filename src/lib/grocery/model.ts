/**
 * Pure per-source grocery checkmark ownership, legacy meal fallback, and toggle/reset planners.
 */
import type {
  GroceryListRecord,
  IngredientItem,
  MealRecipeEntry,
  MealRecord,
  RecipeRecord,
} from '$lib/types';

export const EMPTY_GROCERY_LIST: GroceryListRecord = {
  id: 'global',
  updatedAt: 0,
  recipes: [],
  extraIngredients: [],
  extraCheckedShopKeys: [],
  manualItems: [],
};

export const EXTRA_FILTER_ID = '__extra__';

export function getIngredientKey(item: IngredientItem): string {
  return item.canonicalKey || item.raw.toLowerCase();
}

export function getItemsCanonicalKeys(items: readonly IngredientItem[]): Set<string> {
  const keys = new Set<string>();
  for (const item of items) {
    const key = getIngredientKey(item);
    if (key) keys.add(key);
  }
  return keys;
}

export function getRecipeCanonicalKeys(recipe: RecipeRecord): Set<string> {
  const keys = new Set<string>();
  for (const group of recipe.groups) {
    for (const item of group.ingredients) {
      const key = getIngredientKey(item);
      if (key) keys.add(key);
    }
  }
  return keys;
}

export function sanitizeKeysForRecipe(
  keys: readonly string[],
  recipe?: RecipeRecord,
): string[] {
  const allowed = recipe ? getRecipeCanonicalKeys(recipe) : undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of keys) {
    if (typeof key !== 'string' || !key || seen.has(key)) continue;
    if (allowed && !allowed.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export function getMealEntryCheckedKeys(
  meal: MealRecord,
  entry: MealRecipeEntry,
  recipe?: RecipeRecord,
): string[] {
  if (Array.isArray(entry.checkedShopKeys)) {
    return entry.checkedShopKeys.filter((k) => typeof k === 'string' && k.length > 0);
  }
  return sanitizeKeysForRecipe(meal.checkedShopKeys ?? [], recipe);
}

export function materializeMealCheckedKeys(
  meal: MealRecord,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): MealRecord {
  const items = meal.items.map((entry) => {
    if (Array.isArray(entry.checkedShopKeys)) return entry;
    const recipe = recipeMap.get(entry.recipeId);
    return {
      ...entry,
      checkedShopKeys: getMealEntryCheckedKeys(meal, entry, recipe),
    };
  });
  return { ...meal, items };
}

export function recomputeMealSummaryCheckedKeys(
  meal: MealRecord,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): string[] {
  const totalByKey = new Map<string, number>();
  const checkedByKey = new Map<string, number>();

  for (const entry of meal.items) {
    const recipe = recipeMap.get(entry.recipeId);
    if (!recipe) continue;
    const recipeKeys = getRecipeCanonicalKeys(recipe);
    const checkedSet = new Set(getMealEntryCheckedKeys(meal, entry, recipe));
    for (const key of recipeKeys) {
      totalByKey.set(key, (totalByKey.get(key) ?? 0) + 1);
      if (checkedSet.has(key)) {
        checkedByKey.set(key, (checkedByKey.get(key) ?? 0) + 1);
      }
    }
  }

  const summary: string[] = [];
  for (const [key, total] of totalByKey) {
    if (checkedByKey.get(key) === total) {
      summary.push(key);
    }
  }
  return summary;
}

export function applyMealShopToggle(
  meal: MealRecord,
  key: string,
  targetRecipeIds: ReadonlySet<string> | undefined,
  checked: boolean,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): MealRecord {
  const base = materializeMealCheckedKeys(meal, recipeMap);
  const items = base.items.map((entry) => {
    if (targetRecipeIds && !targetRecipeIds.has(entry.recipeId)) {
      return entry;
    }
    const current = entry.checkedShopKeys ?? [];
    if (checked) {
      const recipe = recipeMap.get(entry.recipeId);
      if (!recipe || !getRecipeCanonicalKeys(recipe).has(key)) {
        return entry;
      }
      if (current.includes(key)) return entry;
      return { ...entry, checkedShopKeys: [...current, key] };
    }
    if (!current.includes(key)) return entry;
    return { ...entry, checkedShopKeys: current.filter((k) => k !== key) };
  });

  const next: MealRecord = { ...base, items };
  next.checkedShopKeys = recomputeMealSummaryCheckedKeys(next, recipeMap);
  return next;
}

export function applyMealShopReset(
  meal: MealRecord,
  targetRecipeIds: ReadonlySet<string> | undefined,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): MealRecord {
  const base = materializeMealCheckedKeys(meal, recipeMap);
  const items = base.items.map((entry) => {
    if (targetRecipeIds && !targetRecipeIds.has(entry.recipeId)) {
      return entry;
    }
    if ((entry.checkedShopKeys?.length ?? 0) === 0) return entry;
    return { ...entry, checkedShopKeys: [] };
  });

  const next: MealRecord = { ...base, items };
  next.checkedShopKeys = recomputeMealSummaryCheckedKeys(next, recipeMap);
  return next;
}
