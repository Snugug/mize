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
import type {
  GroceryListRecord,
  ImageRecord,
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
}>({
  ready: false,
  recipes: [],
  meals: [],
  grocery: structuredClone(EMPTY_GROCERY_LIST),
  draftKeys: [],
  imageUrls: {},
});

const pendingImages = new Set<string>();
let inFlightLoad: Promise<void> | undefined;
let loadSeq = 0;

export function loadCookbook(): Promise<void> {
  const seq = ++loadSeq;
  const current = (async () => {
    try {
      const [recipes, meals, draftKeys, grocery] = await Promise.all([
        database.allRecipes(),
        database.allMeals(),
        database.allDraftKeys(),
        database.getGroceryList(),
      ]);
      cookbook.recipes = recipes.sort((a, b) => b.updatedAt - a.updatedAt);
      cookbook.meals = meals.sort(
        (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
      );
      cookbook.draftKeys = draftKeys;
      cookbook.grocery = grocery ?? structuredClone(EMPTY_GROCERY_LIST);
      cookbook.ready = true;

      for (const r of recipes) {
        if (r.imageHash) void ensureImageUrl(r.imageHash);
      }
    } catch {
      cookbook.ready = true;
    } finally {
      if (loadSeq === seq) {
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

export function getMealIdsForRecipe(recipeId: string): string[] {
  return cookbook.meals
    .filter((m) => m.items.some((i) => i.recipeId === recipeId))
    .map((m) => m.id);
}

export async function saveRecipe(recipe: RecipeRecord): Promise<void> {
  const plain: RecipeRecord = structuredClone($state.snapshot(recipe));
  plain.updatedAt = Date.now();
  await database.putRecipe(plain);
  await loadCookbook();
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
  const updated: RecipeRecord = {
    ...structuredClone($state.snapshot(existing)),
    ...patch,
    updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
  };
  await database.putRecipe(updated);
  cookbook.recipes = cookbook.recipes.map((r) => (r.id === id ? updated : r));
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
  const floor = Math.max(existing?.updatedAt ?? 0, plain.updatedAt || 0);
  plain.updatedAt = Math.max(Date.now(), floor + 1);
  const exists = Boolean(existing);
  cookbook.meals = (
    exists
      ? cookbook.meals.map((m) => (m.id === plain.id ? plain : m))
      : [...cookbook.meals, plain]
  ).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  await database.putMeal(plain);
}

export async function saveGrocery(next: GroceryListRecord): Promise<void> {
  const plain: GroceryListRecord = structuredClone($state.snapshot(next));
  if (cookbook.ready) {
    const validIds = new Set(cookbook.recipes.map((r) => r.id));
    plain.recipes = plain.recipes.filter((r) => validIds.has(r.recipeId));
  }
  const floor = Math.max(cookbook.grocery.updatedAt || 0, plain.updatedAt || 0);
  plain.updatedAt = Math.max(Date.now(), floor + 1);
  cookbook.grocery = plain;
  await database.putGroceryList(plain);
}

export async function removeMeal(id: string): Promise<void> {
  await database.deleteMeal(id);
  await loadCookbook();
}

export async function toggleRecipeInMeal(
  mealId: string,
  recipeId: string,
  scale = 1,
): Promise<{ added: boolean; mealName: string }> {
  const meal = cookbook.meals.find((m) => m.id === mealId);
  if (!meal) return { added: false, mealName: '' };
  const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
  const plain = materializeMealCheckedKeys(
    structuredClone($state.snapshot(meal)),
    recipeMap,
  );
  const exists = plain.items.some((item) => item.recipeId === recipeId);
  if (exists) {
    plain.items = plain.items.filter((item) => item.recipeId !== recipeId);
  } else {
    plain.items = [
      ...plain.items,
      { recipeId, scale, addedAt: Date.now(), checkedShopKeys: [] },
    ];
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
): Promise<MealRecord> {
  const meal: MealRecord = {
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    name: name.trim() || 'Untitled Meal',
    items: [{ recipeId, scale, addedAt: Date.now(), checkedShopKeys: [] }],
    checkedShopKeys: [],
  };
  await database.putMeal(meal);
  await loadCookbook();
  return meal;
}
