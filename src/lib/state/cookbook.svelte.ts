/**
 * Central reactive Svelte 5 store backed by the native IndexedDB Worker.
 */
import { database } from '$lib/db/client';
import {
  EMPTY_GROCERY_LIST,
  materializeMealCheckedKeys,
  recomputeMealSummaryCheckedKeys,
} from '$lib/grocery';
import { pruneMealPlan } from '$lib/planner';
import { setMealDateTime } from '$lib/planner/mutations';
import { recipeEntryKey, resolveRecipeVariant } from '$lib/recipe/variants';
import {
  cleanExcludedOptionalIds,
  pruneRecipeReferences,
} from '$lib/state/cookbook-prune';
import type {
  GroceryListRecord,
  ImageRecord,
  MealRecipeEntry,
  MealRecord,
  RecipeRecord,
} from '$lib/types';

export const cookbook = $state<{
  ready: boolean;
  recipes: RecipeRecord[];
  meals: MealRecord[];
  grocery: GroceryListRecord;
  draftKeys: string[];
  imageUrls: Record<string, string>;
  reloadVersion: number;
}>({
  ready: false,
  recipes: [],
  meals: [],
  grocery: structuredClone(EMPTY_GROCERY_LIST),
  draftKeys: [],
  imageUrls: {},
  reloadVersion: 0,
});

const pendingImages = new Set<string>();
let inFlightLoad: Promise<void> | undefined;
let loadSeq = 0;

function bumpLoadEpoch(): boolean {
  const hadInFlight = Boolean(inFlightLoad);
  loadSeq += 1;
  inFlightLoad = undefined;
  return hadInFlight;
}

export function getRecipeEditedAt(
  recipe: Pick<RecipeRecord, 'updatedAt' | 'editedAt'>,
): number {
  return recipe.editedAt ?? recipe.updatedAt;
}

export function loadCookbook(): Promise<void> {
  const seq = ++loadSeq;
  let current!: Promise<void>;
  current = (async () => {
    try {
      const [recipes, meals, draftKeys, grocery] = await Promise.all([
        database.allRecipes(),
        database.allMeals(),
        database.allDraftKeys(),
        database.getGroceryList(),
      ]);
      if (loadSeq !== seq) return;
      cookbook.recipes = recipes.sort(
        (a, b) => getRecipeEditedAt(b) - getRecipeEditedAt(a),
      );
      cookbook.meals = meals.sort(
        (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
      );
      cookbook.draftKeys = draftKeys;
      cookbook.grocery = grocery ?? structuredClone(EMPTY_GROCERY_LIST);
      cookbook.reloadVersion += 1;
      cookbook.ready = true;

      for (const r of recipes) {
        if (r.imageHash) void ensureImageUrl(r.imageHash);
      }
    } catch {
      if (loadSeq !== seq) return;
      cookbook.ready = true;
    } finally {
      if (inFlightLoad === current) {
        inFlightLoad = undefined;
      }
    }
  })();

  inFlightLoad = current;
  return current;
}

export function ensureCookbookLoaded(): Promise<void> {
  if (cookbook.ready) return Promise.resolve();
  return inFlightLoad ?? loadCookbook();
}

export async function ensureImageUrl(hash: string): Promise<string | undefined> {
  if (cookbook.imageUrls[hash]) return cookbook.imageUrls[hash];
  if (pendingImages.has(hash)) return undefined;
  pendingImages.add(hash);
  try {
    const rec = await database.getImage(hash);
    if (!rec) return undefined;
    const url = URL.createObjectURL(rec.blob);
    cookbook.imageUrls = { ...cookbook.imageUrls, [hash]: url };
    return url;
  } finally {
    pendingImages.delete(hash);
  }
}

export async function saveImage(image: ImageRecord): Promise<void> {
  await database.putImage(image);
  if (!cookbook.imageUrls[image.hash]) {
    const url = URL.createObjectURL(image.blob);
    cookbook.imageUrls = { ...cookbook.imageUrls, [image.hash]: url };
  }
}

export function hasDraft(key: string): boolean {
  return cookbook.draftKeys.includes(key);
}

export async function refreshDraftKeys(): Promise<void> {
  cookbook.draftKeys = await database.allDraftKeys();
}

export function getMealIdsForRecipe(
  recipeId: string,
  variantId?: string,
): string[] {
  const targetKey = recipeEntryKey(recipeId, variantId);
  return cookbook.meals
    .filter((m) =>
      m.items.some((i) => recipeEntryKey(i.recipeId, i.variantId) === targetKey),
    )
    .map((m) => m.id);
}

export async function saveRecipe(recipe: RecipeRecord): Promise<void> {
  const plain: RecipeRecord = structuredClone($state.snapshot(recipe));
  const existing = cookbook.recipes.find((r) => r.id === plain.id);
  const floor = Math.max(
    existing?.updatedAt ?? 0,
    existing?.editedAt ?? 0,
    plain.updatedAt || 0,
    plain.editedAt || 0,
  );
  const nextTs = Math.max(Date.now(), floor + 1);
  plain.updatedAt = nextTs;
  plain.editedAt = nextTs;
  await database.putRecipe(plain);
  await loadCookbook();

  const { updatedMeals, updatedGrocery } = pruneRecipeReferences(
    plain,
    cookbook.meals,
    cookbook.grocery,
    cookbook.recipes,
  );
  const writes: Promise<unknown>[] = updatedMeals.map((m) => saveMeal(m));
  if (updatedGrocery) {
    writes.push(saveGrocery(updatedGrocery));
  }
  if (writes.length > 0) {
    await Promise.all(writes);
  }
}

export async function removeRecipe(id: string): Promise<void> {
  await database.deleteRecipe(id);
  await loadCookbook();
}

export async function updateRecipeMeta(
  id: string,
  patch: Partial<Pick<RecipeRecord, 'rating' | 'favorite'>>,
): Promise<void> {
  const existing = cookbook.recipes.find((r) => r.id === id);
  if (!existing) return;
  const hadInFlight = bumpLoadEpoch();
  const updated: RecipeRecord = {
    ...structuredClone($state.snapshot(existing)),
    ...patch,
    editedAt: getRecipeEditedAt(existing),
    updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
  };
  cookbook.recipes = cookbook.recipes.map((r) => (r.id === id ? updated : r));
  await database.putRecipe(updated);
  if (hadInFlight) void loadCookbook();
}

export async function createMeal(
  name: string,
  options?: { serveDate?: string; serveTime?: string },
): Promise<MealRecord> {
  const base: MealRecord = {
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    name: name.trim() || 'Untitled Meal',
    items: [],
    checkedShopKeys: [],
  };
  const meal = options ? setMealDateTime(base, options) : base;
  await database.putMeal(meal);
  await loadCookbook();
  return meal;
}

export async function saveMeal(meal: MealRecord): Promise<void> {
  const plain: MealRecord = structuredClone($state.snapshot(meal));
  const existing = cookbook.meals.find((m) => m.id === plain.id);
  const hadInFlight = bumpLoadEpoch();
  const floor = Math.max(existing?.updatedAt ?? 0, plain.updatedAt || 0);
  plain.updatedAt = Math.max(Date.now(), floor + 1);
  const exists = Boolean(existing);
  cookbook.meals = (
    exists
      ? cookbook.meals.map((m) => (m.id === plain.id ? plain : m))
      : [...cookbook.meals, plain]
  ).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  await database.putMeal(plain);
  if (hadInFlight) void loadCookbook();
}

export async function saveGrocery(next: GroceryListRecord): Promise<void> {
  const plain: GroceryListRecord = structuredClone($state.snapshot(next));
  const hadInFlight = bumpLoadEpoch();
  if (cookbook.ready) {
    const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
    plain.recipes = plain.recipes.filter((entry) => {
      const base = recipeMap.get(entry.recipeId);
      if (!base) return false;
      if (entry.variantId) {
        return Boolean(base.variants?.some((v) => v.id === entry.variantId));
      }
      return true;
    });
  }
  const floor = Math.max(cookbook.grocery.updatedAt || 0, plain.updatedAt || 0);
  plain.updatedAt = Math.max(Date.now(), floor + 1);
  cookbook.grocery = plain;
  await database.putGroceryList(plain);
  if (hadInFlight) void loadCookbook();
}

export async function removeMeal(id: string): Promise<void> {
  await database.deleteMeal(id);
  await loadCookbook();
}

export interface MealRecipeEntryOptions {
  variantId?: string;
  excludedOptionalGroupIds?: readonly string[];
}

function buildMealRecipeEntry(
  recipeId: string,
  scale: number,
  recipe: RecipeRecord | undefined,
  options?: MealRecipeEntryOptions,
): MealRecipeEntry | undefined {
  const variantId = options?.variantId;
  if (variantId && !recipe?.variants?.some((v) => v.id === variantId)) {
    return undefined;
  }
  const cleanExcluded = recipe
    ? cleanExcludedOptionalIds(
        resolveRecipeVariant(recipe, variantId).allGroups,
        options?.excludedOptionalGroupIds,
      )
    : [];
  return {
    recipeId,
    ...(variantId ? { variantId } : {}),
    scale,
    addedAt: Date.now(),
    checkedShopKeys: [],
    ...(cleanExcluded.length > 0
      ? { excludedOptionalGroupIds: cleanExcluded }
      : {}),
  };
}

export async function toggleRecipeInMeal(
  mealId: string,
  recipeId: string,
  scale = 1,
  options?: MealRecipeEntryOptions,
): Promise<{ added: boolean; mealName: string }> {
  const meal = cookbook.meals.find((m) => m.id === mealId);
  if (!meal) return { added: false, mealName: '' };
  const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
  const plain = materializeMealCheckedKeys(
    structuredClone($state.snapshot(meal)),
    recipeMap,
  );
  const targetKey = recipeEntryKey(recipeId, options?.variantId);
  const exists = plain.items.some(
    (item) => recipeEntryKey(item.recipeId, item.variantId) === targetKey,
  );
  if (exists) {
    plain.items = plain.items.filter(
      (item) => recipeEntryKey(item.recipeId, item.variantId) !== targetKey,
    );
  } else {
    const entry = buildMealRecipeEntry(
      recipeId,
      scale,
      recipeMap.get(recipeId),
      options,
    );
    if (!entry) return { added: false, mealName: meal.name };
    plain.items = [...plain.items, entry];
  }
  const next = exists ? pruneMealPlan(plain, cookbook.recipes) : plain;
  next.checkedShopKeys = recomputeMealSummaryCheckedKeys(next, recipeMap);
  await saveMeal(next);
  return { added: !exists, mealName: next.name };
}

export async function createMealWithRecipe(
  name: string,
  recipeId: string,
  scale = 1,
  options?: MealRecipeEntryOptions,
): Promise<MealRecord> {
  const recipe = cookbook.recipes.find((r) => r.id === recipeId);
  const entry = buildMealRecipeEntry(recipeId, scale, recipe, options);
  const meal: MealRecord = {
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    name: name.trim() || 'Untitled Meal',
    items: entry ? [entry] : [],
    checkedShopKeys: [],
  };
  await database.putMeal(meal);
  await loadCookbook();
  return meal;
}
