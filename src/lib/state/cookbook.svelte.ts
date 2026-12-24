/**
 * Central reactive Svelte 5 store backed by the native IndexedDB Worker.
 */
import { database } from '$lib/db/client';
import { pruneMealPlan } from '$lib/planner';
import type { ImageRecord, MealRecord, RecipeRecord } from '$lib/types';

export const cookbook = $state<{
  ready: boolean;
  recipes: RecipeRecord[];
  meals: MealRecord[];
  draftKeys: string[];
  imageUrls: Record<string, string>;
}>({
  ready: false,
  recipes: [],
  meals: [],
  draftKeys: [],
  imageUrls: {},
});

const pendingImages = new Set<string>();

export async function loadCookbook(): Promise<void> {
  try {
    const [recipes, meals, draftKeys] = await Promise.all([
      database.allRecipes(),
      database.allMeals(),
      database.allDraftKeys(),
    ]);
    cookbook.recipes = recipes.sort((a, b) => b.updatedAt - a.updatedAt);
    cookbook.meals = meals.sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
    cookbook.draftKeys = draftKeys;
    cookbook.ready = true;

    for (const r of recipes) {
      if (r.imageHash) void ensureImageUrl(r.imageHash);
    }
  } catch {
    cookbook.ready = true;
  }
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
    updatedAt: Date.now(),
  };
  await database.putRecipe(updated);
  cookbook.recipes = cookbook.recipes.map((r) => (r.id === id ? updated : r));
}

export async function createMeal(name: string): Promise<MealRecord> {
  const meal: MealRecord = {
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    name: name.trim() || 'Untitled Meal',
    items: [],
    checkedShopKeys: [],
  };
  await database.putMeal(meal);
  await loadCookbook();
  return meal;
}

export async function saveMeal(meal: MealRecord): Promise<void> {
  const plain: MealRecord = structuredClone($state.snapshot(meal));
  plain.updatedAt = Date.now();
  const exists = cookbook.meals.some((m) => m.id === plain.id);
  cookbook.meals = (
    exists
      ? cookbook.meals.map((m) => (m.id === plain.id ? plain : m))
      : [...cookbook.meals, plain]
  ).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  await database.putMeal(plain);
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
  const plain: MealRecord = structuredClone($state.snapshot(meal));
  const exists = plain.items.some((item) => item.recipeId === recipeId);
  if (exists) {
    plain.items = plain.items.filter((item) => item.recipeId !== recipeId);
  } else {
    plain.items = [...plain.items, { recipeId, scale, addedAt: Date.now() }];
  }
  const pruned = exists ? pruneMealPlan(plain, cookbook.recipes) : plain;
  pruned.updatedAt = Date.now();
  await database.putMeal(pruned);
  await loadCookbook();
  return { added: !exists, mealName: pruned.name };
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
    items: [{ recipeId, scale, addedAt: Date.now() }],
    checkedShopKeys: [],
  };
  await database.putMeal(meal);
  await loadCookbook();
  return meal;
}
