/**
 * Core reactive Global Grocery List mutations: standalone recipes/variants,
 * meal inclusion, parsed open-list extra ingredients, and clear list.
 */
import {
  getItemsCanonicalKeys,
  resolveExtraIngredients,
  sanitizeKeysForRecipe,
} from '$lib/grocery';
import { parseIngredientBlock } from '$lib/nlp/ingredients';
import { resolveRecipeWithSubRecipes } from '$lib/recipe/sub-recipes';
import { recipeEntryKey, resolveRecipeVariant } from '$lib/recipe/variants';
import {
  cookbook,
  ensureCookbookLoaded,
  saveGrocery,
  saveMeal,
} from '$lib/state/cookbook.svelte';
import { cleanExcludedOptionalIds } from '$lib/state/cookbook-prune';
import {
  mirrorRecipeSession,
  readRecipeSession,
} from '$lib/state/recipe-session-queue';
import { getIncludedMealsForRecipe } from '$lib/state/recipe-shop-links.svelte';
import type { GroceryRecipeEntry } from '$lib/types';

export { mirrorRecipeSession, readRecipeSession, writeRecipeSession } from './recipe-session-queue';
export { resetGlobalGroceryChecks, toggleLinkedShopItem } from './grocery-links.svelte';
export {
  getIncludedMealsForRecipe,
  getRecipeShopCheckedKeys,
  resetRecipeShopKeys,
  toggleRecipeShopKey,
} from './recipe-shop-links.svelte';

export interface GroceryEntryOptions {
  variantId?: string;
  excludedOptionalGroupIds?: readonly string[];
}

export function getGroceryRecipeEntry(
  recipeId: string,
  variantId?: string,
): GroceryRecipeEntry | undefined {
  const targetKey = recipeEntryKey(recipeId, variantId);
  return cookbook.grocery.recipes.find(
    (r) => recipeEntryKey(r.recipeId, r.variantId) === targetKey,
  );
}

export function isRecipeInGroceryList(
  recipeId: string,
  variantId?: string,
): boolean {
  return getGroceryRecipeEntry(recipeId, variantId) !== undefined;
}

export async function addRecipeToGroceryList(
  recipeId: string,
  scale?: number,
  seedCheckedKeys?: string[],
  options?: GroceryEntryOptions,
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const variantId = options?.variantId;
  const base = cookbook.recipes.find((r) => r.id === recipeId);
  if (!base) return;
  if (variantId && !base.variants?.some((v) => v.id === variantId)) return;
  if (isRecipeInGroceryList(recipeId, variantId)) return;

  const entryKey = recipeEntryKey(recipeId, variantId);
  const inIncludedMeal = getIncludedMealsForRecipe(recipeId, variantId).length > 0;
  let resolvedScale = scale;
  let rawKeys = seedCheckedKeys;
  let rawExcluded = options?.excludedOptionalGroupIds;

  if (
    resolvedScale === undefined ||
    (rawKeys === undefined && !inIncludedMeal) ||
    rawExcluded === undefined
  ) {
    const session = await readRecipeSession(entryKey);
    if (resolvedScale === undefined) {
      resolvedScale =
        session && Number.isFinite(session.scale) && session.scale > 0
          ? session.scale
          : 1;
    }
    if (rawKeys === undefined && !inIncludedMeal) {
      rawKeys = session?.checkedShopKeys ?? [];
    }
    if (rawExcluded === undefined) {
      rawExcluded = session?.excludedOptionalGroupIds ?? [];
    }
  }

  if (isRecipeInGroceryList(recipeId, variantId)) return;

  const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
  const baseResolved = resolveRecipeVariant(base, variantId);
  const cleanExcluded = cleanExcludedOptionalIds(
    baseResolved.allGroups,
    rawExcluded,
  );
  const resolved = resolveRecipeWithSubRecipes(base, recipeMap, {
    variantId,
    excludedOptionalGroupIds: cleanExcluded,
  });

  const checkedShopKeys =
    inIncludedMeal && seedCheckedKeys === undefined
      ? []
      : sanitizeKeysForRecipe(rawKeys ?? [], resolved.activeRecipe);

  const safeScale =
    Number.isFinite(resolvedScale) && resolvedScale > 0 && resolvedScale <= 20
      ? Math.round(resolvedScale * 100) / 100
      : 1;

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  copy.recipes = [
    ...copy.recipes,
    {
      recipeId,
      ...(variantId ? { variantId } : {}),
      scale: safeScale,
      addedAt: Date.now(),
      checkedShopKeys,
      ...(cleanExcluded.length > 0
        ? { excludedOptionalGroupIds: cleanExcluded }
        : {}),
    },
  ];
  await saveGrocery(copy);
}

export async function removeRecipeFromGroceryList(
  recipeId: string,
  variantId?: string,
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();
  const entry = getGroceryRecipeEntry(recipeId, variantId);
  if (!entry) return;

  const entryKey = recipeEntryKey(recipeId, variantId);
  const preservedScale = entry.scale;
  const preservedKeys = [...(entry.checkedShopKeys ?? [])];
  const preservedExcluded = [...(entry.excludedOptionalGroupIds ?? [])];

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  copy.recipes = copy.recipes.filter(
    (r) => recipeEntryKey(r.recipeId, r.variantId) !== entryKey,
  );

  await Promise.all([
    saveGrocery(copy),
    mirrorRecipeSession(entryKey, {
      scale: preservedScale,
      checkedShopKeys: preservedKeys,
      excludedOptionalGroupIds: preservedExcluded,
    }),
  ]);
}

export async function toggleRecipeInGroceryList(
  recipeId: string,
  scale?: number,
  seedCheckedKeys?: string[],
  options?: GroceryEntryOptions,
): Promise<boolean> {
  if (!cookbook.ready) await ensureCookbookLoaded();
  if (isRecipeInGroceryList(recipeId, options?.variantId)) {
    await removeRecipeFromGroceryList(recipeId, options?.variantId);
    return false;
  }
  await addRecipeToGroceryList(recipeId, scale, seedCheckedKeys, options);
  return isRecipeInGroceryList(recipeId, options?.variantId);
}

export async function setGroceryRecipeScale(
  recipeId: string,
  scale: number,
  options?: { variantId?: string; mirrorSession?: boolean },
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();
  if (!Number.isFinite(scale) || scale <= 0 || scale > 20) return;

  const rounded = Math.round(scale * 100) / 100;
  const variantId = options?.variantId;
  const existing = getGroceryRecipeEntry(recipeId, variantId);
  if (!existing || existing.scale === rounded) return;

  const entryKey = recipeEntryKey(recipeId, variantId);
  const copy = structuredClone($state.snapshot(cookbook.grocery));
  copy.recipes = copy.recipes.map((r) =>
    recipeEntryKey(r.recipeId, r.variantId) === entryKey
      ? { ...r, scale: rounded }
      : r,
  );

  const writes: Promise<unknown>[] = [saveGrocery(copy)];
  if (options?.mirrorSession !== false) {
    writes.push(mirrorRecipeSession(entryKey, { scale: rounded }));
  }
  await Promise.all(writes);
}

export async function setGroceryRecipeExcludedOptional(
  recipeId: string,
  excludedIds: readonly string[],
  options?: { variantId?: string; mirrorSession?: boolean },
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const variantId = options?.variantId;
  const existing = getGroceryRecipeEntry(recipeId, variantId);
  const base = cookbook.recipes.find((r) => r.id === recipeId);
  if (!existing || !base) return;

  const baseResolved = resolveRecipeVariant(base, variantId);
  if (variantId && !baseResolved.variant) return;

  const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
  const cleanExcluded = cleanExcludedOptionalIds(
    baseResolved.allGroups,
    excludedIds,
  );
  const resolved = resolveRecipeWithSubRecipes(base, recipeMap, {
    variantId,
    excludedOptionalGroupIds: cleanExcluded,
  });
  const nextChecked = sanitizeKeysForRecipe(
    existing.checkedShopKeys ?? [],
    resolved.activeRecipe,
  );

  const entryKey = recipeEntryKey(recipeId, variantId);
  const copy = structuredClone($state.snapshot(cookbook.grocery));
  copy.recipes = copy.recipes.map((r) => {
    if (recipeEntryKey(r.recipeId, r.variantId) !== entryKey) return r;
    const updated: GroceryRecipeEntry = {
      ...r,
      checkedShopKeys: nextChecked,
    };
    if (cleanExcluded.length > 0) {
      updated.excludedOptionalGroupIds = cleanExcluded;
    } else {
      delete updated.excludedOptionalGroupIds;
    }
    return updated;
  });

  const writes: Promise<unknown>[] = [saveGrocery(copy)];
  if (options?.mirrorSession !== false) {
    writes.push(
      mirrorRecipeSession(entryKey, {
        excludedOptionalGroupIds: cleanExcluded,
        checkedShopKeys: nextChecked,
      }),
    );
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
 * Append parsed extra ingredients to the global grocery list, preserving existing
 * added items and unchecking any canonical keys that were just re-added.
 */
export async function addExtraGroceryIngredients(rawText: string): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const parsed = parseIngredientBlock(rawText).filter(
    (item) => item.canonicalKey.length > 0,
  );
  if (parsed.length === 0) return;

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  const prev = resolveExtraIngredients(copy);
  const addedKeys = getItemsCanonicalKeys(parsed);

  copy.extraIngredients = [...prev.ingredients, ...parsed];
  copy.extraCheckedShopKeys = prev.checkedShopKeys.filter(
    (k) => !addedKeys.has(k),
  );
  copy.manualItems = [];
  await saveGrocery(copy);
}

/**
 * Clear all sources from the global grocery list: un-include all meals, remove all
 * standalone recipes (copying scale, checkmarks & optional exclusions back to sessions),
 * and clear extra items.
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
        mirrorRecipeSession(recipeEntryKey(entry.recipeId, entry.variantId), {
          scale: entry.scale,
          checkedShopKeys: [...(entry.checkedShopKeys ?? [])],
          excludedOptionalGroupIds: [...(entry.excludedOptionalGroupIds ?? [])],
        }),
      );
    }
  }

  await Promise.all(writes);
}
