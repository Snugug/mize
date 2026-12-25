/**
 * Pure sorting, query filtering, and faceted meal/recipe filter helpers
 * for shopping lists and global grocery views.
 */
import type { AggregatedIngredient } from '$lib/types';
import type { GroceryContribution } from './aggregate';
import { EXTRA_FILTER_ID } from './model';

export interface FilterOption {
  value: string;
  label: string;
}

export interface GroceryFilterCriteria {
  mealIds?: readonly string[];
  recipeIds?: readonly string[];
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
    } else {
      const key = c.entryKey ?? c.recipeId;
      if (key && c.recipeName && !byId.has(key)) {
        byId.set(key, c.recipeName);
      }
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
      const recipeKey = c.entryKey ?? c.recipeId;
      const matchesRecipe = Boolean(recipeKey && recipeSet.has(recipeKey));
      const matchesExtra = Boolean(c.isExtra && recipeSet.has(EXTRA_FILTER_ID));
      if (!matchesRecipe && !matchesExtra) return false;
    }
    return true;
  });
}
