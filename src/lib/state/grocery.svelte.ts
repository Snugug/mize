/**
 * Core reactive Global Grocery List mutations: standalone recipes, meal inclusion,
 * parsed open-list extra ingredients, and clear list.
 */
import {
  getItemsCanonicalKeys,
  resolveExtraIngredients,
  sanitizeKeysForRecipe,
} from '$lib/grocery';
import { parseIngredientBlock } from '$lib/nlp/ingredients';
import {
  cookbook,
  ensureCookbookLoaded,
  saveGrocery,
  saveMeal,
} from '$lib/state/cookbook.svelte';
import {
  getIncludedMealsForRecipe,
  mirrorRecipeSession,
  readRecipeSession,
} from '$lib/state/grocery-links.svelte';
import type { GroceryRecipeEntry } from '$lib/types';

export {
  getIncludedMealsForRecipe,
  getRecipeShopCheckedKeys,
  mirrorRecipeSession,
  readRecipeSession,
  resetGlobalGroceryChecks,
  resetRecipeShopKeys,
  toggleLinkedShopItem,
  toggleRecipeShopKey,
  writeRecipeSession,
} from './grocery-links.svelte';

export function getGroceryRecipeEntry(
  recipeId: string,
): GroceryRecipeEntry | undefined {
  return cookbook.grocery.recipes.find((r) => r.recipeId === recipeId);
}

export function isRecipeInGroceryList(recipeId: string): boolean {
  return cookbook.grocery.recipes.some((r) => r.recipeId === recipeId);
}

export async function addRecipeToGroceryList(
  recipeId: string,
  scale?: number,
  seedCheckedKeys?: string[],
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();
  if (isRecipeInGroceryList(recipeId)) return;

  const inIncludedMeal = getIncludedMealsForRecipe(recipeId).length > 0;
  let resolvedScale = scale;
  let rawKeys = seedCheckedKeys;

  if (resolvedScale === undefined || (rawKeys === undefined && !inIncludedMeal)) {
    const session = await readRecipeSession(recipeId);
    if (resolvedScale === undefined) {
      resolvedScale =
        session && Number.isFinite(session.scale) && session.scale > 0
          ? session.scale
          : 1;
    }
    if (rawKeys === undefined && !inIncludedMeal) {
      rawKeys = session?.checkedShopKeys ?? [];
    }
  }

  if (isRecipeInGroceryList(recipeId)) return;

  const recipe = cookbook.recipes.find((r) => r.id === recipeId);
  const checkedShopKeys =
    inIncludedMeal && seedCheckedKeys === undefined
      ? []
      : sanitizeKeysForRecipe(rawKeys ?? [], recipe);

  const safeScale =
    Number.isFinite(resolvedScale) && resolvedScale > 0 && resolvedScale <= 20
      ? Math.round(resolvedScale * 100) / 100
      : 1;

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  copy.recipes = [
    ...copy.recipes,
    {
      recipeId,
      scale: safeScale,
      addedAt: Date.now(),
      checkedShopKeys,
    },
  ];
  await saveGrocery(copy);
}

export async function removeRecipeFromGroceryList(
  recipeId: string,
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();
  const entry = getGroceryRecipeEntry(recipeId);
  if (!entry) return;

  const preservedScale = entry.scale;
  const preservedKeys = [...(entry.checkedShopKeys ?? [])];

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  copy.recipes = copy.recipes.filter((r) => r.recipeId !== recipeId);

  await Promise.all([
    saveGrocery(copy),
    mirrorRecipeSession(recipeId, {
      scale: preservedScale,
      checkedShopKeys: preservedKeys,
    }),
  ]);
}

export async function toggleRecipeInGroceryList(
  recipeId: string,
  scale?: number,
  seedCheckedKeys?: string[],
): Promise<boolean> {
  if (!cookbook.ready) await ensureCookbookLoaded();
  if (isRecipeInGroceryList(recipeId)) {
    await removeRecipeFromGroceryList(recipeId);
    return false;
  }
  await addRecipeToGroceryList(recipeId, scale, seedCheckedKeys);
  return true;
}

export async function setGroceryRecipeScale(
  recipeId: string,
  scale: number,
  options?: { mirrorSession?: boolean },
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();
  if (!Number.isFinite(scale) || scale <= 0 || scale > 20) return;

  const rounded = Math.round(scale * 100) / 100;
  const existing = getGroceryRecipeEntry(recipeId);
  if (!existing || existing.scale === rounded) return;

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  copy.recipes = copy.recipes.map((r) =>
    r.recipeId === recipeId ? { ...r, scale: rounded } : r,
  );

  const writes: Promise<unknown>[] = [saveGrocery(copy)];
  if (options?.mirrorSession !== false) {
    writes.push(mirrorRecipeSession(recipeId, { scale: rounded }));
  }
  await Promise.all(writes);
}

export async function setMealIncludedInGroceryList(
  mealId: string,
  included: boolean,
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();
  const meal = cookbook.meals.find((m) => m.id === mealId);
  if (!meal || Boolean(meal.includeInGroceryList) === included) return;

  const copy = structuredClone($state.snapshot(meal));
  copy.includeInGroceryList = included;
  await saveMeal(copy);
}

/**
 * Replace the global grocery list's open-list extra ingredients with parsed lines,
 * preserving checked state for canonical keys that remain in the list.
 */
export async function setExtraGroceryIngredients(rawText: string): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  const prev = resolveExtraIngredients(copy);
  const existingIds = prev.ingredients.map((i) => i.id);
  const parsed = parseIngredientBlock(rawText, existingIds).filter(
    (item) => item.canonicalKey.length > 0,
  );
  const validKeys = getItemsCanonicalKeys(parsed);

  copy.extraIngredients = parsed;
  copy.extraCheckedShopKeys = prev.checkedShopKeys.filter((k) =>
    validKeys.has(k),
  );
  copy.manualItems = [];
  await saveGrocery(copy);
}

/**
 * Clear all sources from the global grocery list: un-include all meals, remove all
 * standalone recipes (copying scale & checkmarks back to sessions), and clear extra items.
 */
export async function clearGlobalGroceryList(): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const writes: Promise<unknown>[] = [];

  for (const meal of cookbook.meals) {
    if (!meal.includeInGroceryList) continue;
    const copy = structuredClone($state.snapshot(meal));
    copy.includeInGroceryList = false;
    writes.push(saveMeal(copy));
  }

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  const standalone = [...copy.recipes];
  const hasExtra =
    (copy.extraIngredients?.length ?? 0) > 0 ||
    (copy.extraCheckedShopKeys?.length ?? 0) > 0 ||
    copy.manualItems.length > 0;

  if (standalone.length > 0 || hasExtra) {
    copy.recipes = [];
    copy.extraIngredients = [];
    copy.extraCheckedShopKeys = [];
    copy.manualItems = [];
    writes.push(saveGrocery(copy));

    for (const entry of standalone) {
      writes.push(
        mirrorRecipeSession(entry.recipeId, {
          scale: entry.scale,
          checkedShopKeys: [...(entry.checkedShopKeys ?? [])],
        }),
      );
    }
  }

  await Promise.all(writes);
}
