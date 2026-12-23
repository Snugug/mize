/**
 * Central reactive Svelte 5 store backed by the native IndexedDB Worker.
 */
import { database } from '$lib/db/client';
import type { ImageRecord, MealRecord, RecipeRecord } from '$lib/types';

export interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'error';
}

let toastCounter = 0;

export const cookbook = $state<{
  ready: boolean;
  recipes: RecipeRecord[];
  meals: MealRecord[];
  draftKeys: string[];
  toasts: ToastItem[];
  imageUrls: Record<string, string>;
}>({
  ready: false,
  recipes: [],
  meals: [],
  draftKeys: [],
  toasts: [],
  imageUrls: {},
});

const pendingImages = new Set<string>();

export function notify(message: string, tone: 'info' | 'error' = 'info'): void {
  const id = ++toastCounter;
  cookbook.toasts = [...cookbook.toasts, { id, message, tone }];
  setTimeout(() => {
    cookbook.toasts = cookbook.toasts.filter((t) => t.id !== id);
  }, 3600);
}

export function dismissToast(id: number): void {
  cookbook.toasts = cookbook.toasts.filter((t) => t.id !== id);
}

export async function loadCookbook(): Promise<void> {
  try {
    const [recipes, meals, draftKeys] = await Promise.all([
      database.allRecipes(),
      database.allMeals(),
      database.allDraftKeys(),
    ]);
    cookbook.recipes = recipes.sort((a, b) => b.updatedAt - a.updatedAt);
    cookbook.meals = meals.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
    cookbook.draftKeys = draftKeys;
    cookbook.ready = true;

    for (const r of recipes) {
      if (r.imageHash) void ensureImageUrl(r.imageHash);
    }
  } catch {
    notify('Could not open local recipe database.', 'error');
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

export function getActiveMeal(): MealRecord | undefined {
  return cookbook.meals.find((m) => m.isActive);
}

export function getMealIdsForRecipe(recipeId: string): string[] {
  return cookbook.meals
    .filter((m) => m.items.some((i) => i.recipeId === recipeId))
    .map((m) => m.id);
}

export function isInActiveMeal(recipeId: string): boolean {
  const active = getActiveMeal();
  return Boolean(active?.items.some((i) => i.recipeId === recipeId));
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

export async function createMeal(
  name: string,
  makeActive = false,
): Promise<MealRecord> {
  const meal: MealRecord = {
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    name: name.trim() || 'Untitled Meal',
    isActive: makeActive || cookbook.meals.length === 0,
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
  await database.putMeal(plain);
  await loadCookbook();
}

export async function activateMeal(id: string | null): Promise<void> {
  await database.setActiveMeal(id);
  await loadCookbook();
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
  plain.updatedAt = Date.now();
  await database.putMeal(plain);
  await loadCookbook();
  return { added: !exists, mealName: plain.name };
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
    isActive: cookbook.meals.length === 0,
    items: [{ recipeId, scale, addedAt: Date.now() }],
    checkedShopKeys: [],
  };
  await database.putMeal(meal);
  await loadCookbook();
  return meal;
}

/**
 * Quick-toggle a recipe in the active meal (auto-creating a meal if none exists).
 */
export async function toggleRecipeInActiveMeal(
  recipeId: string,
  scale = 1,
): Promise<{ added: boolean; mealName: string }> {
  let active = getActiveMeal();
  if (!active) {
    active = await createMeal('Meal', true);
  }
  const plain: MealRecord = structuredClone($state.snapshot(active));
  const exists = plain.items.some((item) => item.recipeId === recipeId);
  if (exists) {
    plain.items = plain.items.filter((item) => item.recipeId !== recipeId);
  } else {
    plain.items = [
      ...plain.items,
      { recipeId, scale, addedAt: Date.now() },
    ];
  }
  plain.updatedAt = Date.now();
  await database.putMeal(plain);
  await loadCookbook();
  return { added: !exists, mealName: plain.name };
}
