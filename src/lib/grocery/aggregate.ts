/**
 * Per-source contribution builders, partial-check remaining aggregation,
 * and faceted meal/recipe filter helpers.
 */
import { aggregateIngredients } from '$lib/nlp/aggregate';
import { parseIngredientLine } from '$lib/nlp/ingredients';
import type {
  AggregatedIngredient,
  GroceryListRecord,
  IngredientItem,
  MealRecord,
  RecipeRecord,
} from '$lib/types';
import {
  EXTRA_FILTER_ID,
  getIngredientKey,
  getMealEntryCheckedKeys,
} from './model';

export type GrocerySourceRef =
  | { kind: 'meal-recipe'; mealId: string; recipeId: string }
  | { kind: 'standalone-recipe'; recipeId: string }
  | { kind: 'extra' };

export interface GroceryContribution {
  ref: GrocerySourceRef;
  mealId?: string;
  mealName?: string;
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

export interface FilterOption {
  value: string;
  label: string;
}

export interface GroceryFilterCriteria {
  mealIds?: readonly string[];
  recipeIds?: readonly string[];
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
    const recipe = recipeMap.get(entry.recipeId);
    if (!recipe) continue;
    out.push({
      ref: { kind: 'meal-recipe', mealId: meal.id, recipeId: recipe.id },
      mealId: meal.id,
      mealName: meal.name,
      recipeId: recipe.id,
      recipeName: recipe.name,
      sourceLabel: recipe.name,
      scale: entry.scale,
      ingredients: recipe.groups.flatMap((g) => g.ingredients),
      checkedShopKeys: getMealEntryCheckedKeys(meal, entry, recipe),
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
      const recipe = recipeMap.get(entry.recipeId);
      if (!recipe) continue;
      out.push({
        ref: { kind: 'meal-recipe', mealId: meal.id, recipeId: recipe.id },
        mealId: meal.id,
        mealName: meal.name,
        recipeId: recipe.id,
        recipeName: recipe.name,
        sourceLabel: `${recipe.name} (${meal.name})`,
        scale: entry.scale,
        ingredients: recipe.groups.flatMap((g) => g.ingredients),
        checkedShopKeys: getMealEntryCheckedKeys(meal, entry, recipe),
      });
    }
  }

  for (const entry of grocery.recipes) {
    const recipe = recipeMap.get(entry.recipeId);
    if (!recipe) continue;
    out.push({
      ref: { kind: 'standalone-recipe', recipeId: recipe.id },
      recipeId: recipe.id,
      recipeName: recipe.name,
      sourceLabel: recipe.name,
      scale: entry.scale,
      ingredients: recipe.groups.flatMap((g) => g.ingredients),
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

export function sortShopItems<T extends AggregatedIngredient>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const nameA = a.alternatives?.[0]?.displayName ?? a.displayName;
    const nameB = b.alternatives?.[0]?.displayName ?? b.displayName;
    return (
      nameA.localeCompare(nameB, undefined, { sensitivity: 'base' }) ||
      a.canonicalKey.localeCompare(b.canonicalKey)
    );
  });
}

export function filterShopItemsByQuery<T extends AggregatedIngredient>(
  items: readonly T[],
  rawQuery: string,
): T[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter((item) => {
    if (item.displayName.toLowerCase().includes(q)) return true;
    if (item.canonicalKey.toLowerCase().includes(q)) return true;
    if (item.notes.some((n) => n.toLowerCase().includes(q))) return true;
    if (
      item.alternatives?.some((alt) =>
        alt.displayName.toLowerCase().includes(q),
      )
    ) {
      return true;
    }
    return false;
  });
}

export function buildMealFilterOptions(
  contributions: readonly GroceryContribution[],
): FilterOption[] {
  const byId = new Map<string, string>();
  for (const c of contributions) {
    if (c.mealId && c.mealName && !byId.has(c.mealId)) {
      byId.set(c.mealId, c.mealName);
    }
  }
  return [...byId.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
}

export function buildRecipeFilterOptions(
  contributions: readonly GroceryContribution[],
): FilterOption[] {
  const byId = new Map<string, string>();
  let hasExtra = false;
  for (const c of contributions) {
    if (c.isExtra) {
      hasExtra = true;
    } else if (c.recipeId && c.recipeName && !byId.has(c.recipeId)) {
      byId.set(c.recipeId, c.recipeName);
    }
  }

  const options: FilterOption[] = [...byId.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));

  if (hasExtra) {
    options.push({ value: EXTRA_FILTER_ID, label: 'Added' });
  }
  return options;
}

export function filterContributions(
  contributions: readonly GroceryContribution[],
  criteria: GroceryFilterCriteria,
): GroceryContribution[] {
  const mealSet =
    criteria.mealIds && criteria.mealIds.length > 0
      ? new Set(criteria.mealIds)
      : undefined;
  const recipeSet =
    criteria.recipeIds && criteria.recipeIds.length > 0
      ? new Set(criteria.recipeIds)
      : undefined;

  if (!mealSet && !recipeSet) return [...contributions];

  return contributions.filter((c) => {
    if (mealSet && (!c.mealId || !mealSet.has(c.mealId))) {
      return false;
    }
    if (recipeSet) {
      const matchesRecipe = Boolean(c.recipeId && recipeSet.has(c.recipeId));
      const matchesExtra = Boolean(c.isExtra && recipeSet.has(EXTRA_FILTER_ID));
      if (!matchesRecipe && !matchesExtra) return false;
    }
    return true;
  });
}
