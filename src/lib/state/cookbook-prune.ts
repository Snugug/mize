/**
 * Pure reference pruning when a recipe is saved: removes deleted variant entries,
 * prunes stale optional-step exclusions, sanitizes shop checkmarks, and prunes
 * meal prep plan overrides across meals and the global grocery list.
 */
import {
  recomputeMealSummaryCheckedKeys,
  sanitizeKeysForRecipe,
} from '$lib/grocery/model';
import { pruneMealPlan } from '$lib/planner';
import { resolveRecipeWithSubRecipes } from '$lib/recipe/sub-recipes';
import { resolveRecipeVariant } from '$lib/recipe/variants';
import type {
  GroceryListRecord,
  GroceryRecipeEntry,
  MealRecipeEntry,
  MealRecord,
  RecipeGroup,
  RecipeRecord,
} from '$lib/types';

export function cleanExcludedOptionalIds(
  allGroups: readonly RecipeGroup[],
  excluded?: readonly string[],
): string[] {
  if (!excluded || excluded.length === 0) return [];
  const optionalIds = new Set(
    allGroups.filter((g) => Boolean(g.optional)).map((g) => g.id),
  );
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of excluded) {
    if (optionalIds.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function sameStringList(
  a?: readonly string[],
  b?: readonly string[],
): boolean {
  const la = a ?? [];
  const lb = b ?? [];
  if (la.length !== lb.length) return false;
  for (let i = 0; i < la.length; i += 1) {
    if (la[i] !== lb[i]) return false;
  }
  return true;
}

function mealTouchesRecipe(meal: MealRecord, recipeId: string): boolean {
  if (meal.items.some((i) => i.recipeId === recipeId)) return true;
  if (meal.plan?.overrides) {
    for (const key of Object.keys(meal.plan.overrides)) {
      if (key.includes(recipeId)) return true;
    }
  }
  if (meal.plan?.checkedSyntheticIds) {
    for (const key of meal.plan.checkedSyntheticIds) {
      if (key.includes(recipeId)) return true;
    }
  }
  return false;
}

export function pruneRecipeReferences(
  recipe: RecipeRecord,
  meals: readonly MealRecord[],
  grocery: GroceryListRecord,
  allRecipes: readonly RecipeRecord[],
): {
  updatedMeals: MealRecord[];
  updatedGrocery?: GroceryListRecord;
} {
  const nextRecipes = allRecipes.some((r) => r.id === recipe.id)
    ? allRecipes.map((r) => (r.id === recipe.id ? recipe : r))
    : [...allRecipes, recipe];
  const recipeMap = new Map(nextRecipes.map((r) => [r.id, r]));
  const validVariantIds = new Set((recipe.variants ?? []).map((v) => v.id));

  const updatedMeals: MealRecord[] = [];
  for (const meal of meals) {
    if (!mealTouchesRecipe(meal, recipe.id)) continue;

    let itemsChanged = false;
    const nextItems: MealRecipeEntry[] = [];

    for (const item of meal.items) {
      if (item.recipeId !== recipe.id) {
        nextItems.push(item);
        continue;
      }
      if (item.variantId && !validVariantIds.has(item.variantId)) {
        itemsChanged = true;
        continue;
      }
      const baseResolved = resolveRecipeVariant(recipe, item.variantId);
      const nextExcluded = cleanExcludedOptionalIds(
        baseResolved.allGroups,
        item.excludedOptionalGroupIds,
      );
      const activeRecipe = resolveRecipeWithSubRecipes(recipe, recipeMap, {
        variantId: item.variantId,
        excludedOptionalGroupIds: nextExcluded,
      }).activeRecipe;
      const nextChecked =
        item.checkedShopKeys !== undefined
          ? sanitizeKeysForRecipe(item.checkedShopKeys, activeRecipe)
          : undefined;

      const excludedChanged = !sameStringList(
        item.excludedOptionalGroupIds,
        nextExcluded,
      );
      const checkedChanged =
        nextChecked !== undefined &&
        !sameStringList(item.checkedShopKeys, nextChecked);

      if (excludedChanged || checkedChanged) {
        itemsChanged = true;
        const copy: MealRecipeEntry = { ...item };
        if (nextChecked !== undefined) copy.checkedShopKeys = nextChecked;
        if (nextExcluded.length > 0) {
          copy.excludedOptionalGroupIds = nextExcluded;
        } else {
          delete copy.excludedOptionalGroupIds;
        }
        nextItems.push(copy);
      } else {
        nextItems.push(item);
      }
    }

    const candidate: MealRecord = { ...meal, items: nextItems };
    const pruned = pruneMealPlan(candidate, nextRecipes);
    pruned.checkedShopKeys = recomputeMealSummaryCheckedKeys(pruned, recipeMap);

    const planChanged =
      JSON.stringify(pruned.plan) !== JSON.stringify(meal.plan);
    const summaryChanged = !sameStringList(
      pruned.checkedShopKeys,
      meal.checkedShopKeys,
    );

    if (itemsChanged || planChanged || summaryChanged) {
      updatedMeals.push(pruned);
    }
  }

  let updatedGrocery: GroceryListRecord | undefined;
  if (grocery.recipes.some((r) => r.recipeId === recipe.id)) {
    let groceryChanged = false;
    const nextGroceryRecipes: GroceryRecipeEntry[] = [];

    for (const entry of grocery.recipes) {
      if (entry.recipeId !== recipe.id) {
        nextGroceryRecipes.push(entry);
        continue;
      }
      if (entry.variantId && !validVariantIds.has(entry.variantId)) {
        groceryChanged = true;
        continue;
      }
      const baseResolved = resolveRecipeVariant(recipe, entry.variantId);
      const nextExcluded = cleanExcludedOptionalIds(
        baseResolved.allGroups,
        entry.excludedOptionalGroupIds,
      );
      const activeRecipe = resolveRecipeWithSubRecipes(recipe, recipeMap, {
        variantId: entry.variantId,
        excludedOptionalGroupIds: nextExcluded,
      }).activeRecipe;
      const nextChecked = sanitizeKeysForRecipe(
        entry.checkedShopKeys ?? [],
        activeRecipe,
      );

      const excludedChanged = !sameStringList(
        entry.excludedOptionalGroupIds,
        nextExcluded,
      );
      const checkedChanged = !sameStringList(
        entry.checkedShopKeys,
        nextChecked,
      );

      if (excludedChanged || checkedChanged) {
        groceryChanged = true;
        const copy: GroceryRecipeEntry = {
          ...entry,
          checkedShopKeys: nextChecked,
        };
        if (nextExcluded.length > 0) {
          copy.excludedOptionalGroupIds = nextExcluded;
        } else {
          delete copy.excludedOptionalGroupIds;
        }
        nextGroceryRecipes.push(copy);
      } else {
        nextGroceryRecipes.push(entry);
      }
    }

    if (groceryChanged) {
      updatedGrocery = { ...grocery, recipes: nextGroceryRecipes };
    }
  }

  return { updatedMeals, updatedGrocery };
}
