/**
 * Native IndexedDB CRUD, tombstone deletion, session persistence, and LWW archive merging.
 */
import type {
  CookSessionRecord,
  ImageRecord,
  MealRecord,
  MergeSummary,
  RecipeDraftRecord,
  RecipeRecord,
} from '$lib/types';
import { committed, connection, result } from './idb';
import { STORES } from './schema';

export interface MergeInput {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: ImageRecord[];
}

export async function allRecipes(includeDeleted = false): Promise<RecipeRecord[]> {
  const db = await connection();
  const tx = db.transaction(STORES.recipes, 'readonly');
  const rows = await result<RecipeRecord[]>(tx.objectStore(STORES.recipes).getAll());
  return includeDeleted ? rows : rows.filter((r) => !r.deletedAt);
}

export async function getRecipe(id: string): Promise<RecipeRecord | undefined> {
  const db = await connection();
  const tx = db.transaction(STORES.recipes, 'readonly');
  return result<RecipeRecord | undefined>(tx.objectStore(STORES.recipes).get(id));
}

export async function putRecipe(recipe: RecipeRecord): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.recipes, 'readwrite');
  tx.objectStore(STORES.recipes).put(recipe);
  await committed(tx);
}

export async function deleteRecipe(
  id: string,
  now: number = Date.now(),
): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.recipes, 'readwrite');
  const store = tx.objectStore(STORES.recipes);
  const existing = await result<RecipeRecord | undefined>(store.get(id));
  if (existing) {
    store.put({
      ...existing,
      deletedAt: now,
      updatedAt: Math.max(now, existing.updatedAt + 1),
    });
  }
  await committed(tx);
}

export async function allMeals(includeDeleted = false): Promise<MealRecord[]> {
  const db = await connection();
  const tx = db.transaction(STORES.meals, 'readonly');
  const rows = await result<MealRecord[]>(tx.objectStore(STORES.meals).getAll());
  return includeDeleted ? rows : rows.filter((m) => !m.deletedAt);
}

export async function getMeal(id: string): Promise<MealRecord | undefined> {
  const db = await connection();
  const tx = db.transaction(STORES.meals, 'readonly');
  return result<MealRecord | undefined>(tx.objectStore(STORES.meals).get(id));
}

export async function putMeal(meal: MealRecord): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.meals, 'readwrite');
  const store = tx.objectStore(STORES.meals);
  if (meal.isActive && !meal.deletedAt) {
    const existing = await result<MealRecord[]>(store.getAll());
    for (const row of existing) {
      if (row.id !== meal.id && row.isActive && !row.deletedAt) {
        store.put({ ...row, isActive: false, updatedAt: meal.updatedAt });
      }
    }
  }
  store.put(meal);
  await committed(tx);
}

export async function setActiveMeal(
  id: string | null,
  now: number = Date.now(),
): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.meals, 'readwrite');
  const store = tx.objectStore(STORES.meals);
  const existing = await result<MealRecord[]>(store.getAll());
  for (const row of existing) {
    if (row.deletedAt) continue;
    const shouldBeActive = id !== null && row.id === id;
    if (row.isActive !== shouldBeActive) {
      store.put({
        ...row,
        isActive: shouldBeActive,
        updatedAt: Math.max(now, row.updatedAt + 1),
      });
    }
  }
  await committed(tx);
}

export async function deleteMeal(
  id: string,
  now: number = Date.now(),
): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.meals, 'readwrite');
  const store = tx.objectStore(STORES.meals);
  const existing = await result<MealRecord | undefined>(store.get(id));
  if (existing) {
    store.put({
      ...existing,
      isActive: false,
      deletedAt: now,
      updatedAt: Math.max(now, existing.updatedAt + 1),
    });
  }
  await committed(tx);
}

export async function getSession(
  key: string,
): Promise<CookSessionRecord | undefined> {
  const db = await connection();
  const tx = db.transaction(STORES.sessions, 'readonly');
  return result<CookSessionRecord | undefined>(
    tx.objectStore(STORES.sessions).get(key),
  );
}

export async function putSession(session: CookSessionRecord): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.sessions, 'readwrite');
  tx.objectStore(STORES.sessions).put(session);
  await committed(tx);
}

export async function deleteSession(key: string): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.sessions, 'readwrite');
  tx.objectStore(STORES.sessions).delete(key);
  await committed(tx);
}

export async function getDraft(
  key: string,
): Promise<RecipeDraftRecord | undefined> {
  const db = await connection();
  const tx = db.transaction(STORES.drafts, 'readonly');
  return result<RecipeDraftRecord | undefined>(
    tx.objectStore(STORES.drafts).get(key),
  );
}

export async function putDraft(draft: RecipeDraftRecord): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.drafts, 'readwrite');
  tx.objectStore(STORES.drafts).put(draft);
  await committed(tx);
}

export async function deleteDraft(key: string): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.drafts, 'readwrite');
  tx.objectStore(STORES.drafts).delete(key);
  await committed(tx);
}

export async function allDraftKeys(): Promise<string[]> {
  const db = await connection();
  const tx = db.transaction(STORES.drafts, 'readonly');
  const keys = await result<IDBValidKey[]>(
    tx.objectStore(STORES.drafts).getAllKeys(),
  );
  return keys.map(String);
}

export async function getImage(hash: string): Promise<ImageRecord | undefined> {
  const db = await connection();
  const tx = db.transaction(STORES.images, 'readonly');
  return result<ImageRecord | undefined>(tx.objectStore(STORES.images).get(hash));
}

export async function putImage(image: ImageRecord): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.images, 'readwrite');
  tx.objectStore(STORES.images).put(image);
  await committed(tx);
}

export async function allImageHashes(): Promise<string[]> {
  const db = await connection();
  const tx = db.transaction(STORES.images, 'readonly');
  const keys = await result<IDBValidKey[]>(
    tx.objectStore(STORES.images).getAllKeys(),
  );
  return keys.map(String);
}

export async function getImagesByHashes(hashes: string[]): Promise<ImageRecord[]> {
  if (hashes.length === 0) return [];
  const db = await connection();
  const tx = db.transaction(STORES.images, 'readonly');
  const store = tx.objectStore(STORES.images);
  const found = await Promise.all(
    hashes.map((h) => result<ImageRecord | undefined>(store.get(h))),
  );
  return found.filter((img): img is ImageRecord => img !== undefined);
}

/**
 * Non-destructively merge incoming recipes, meals, and images using LWW timestamps
 * while preserving the single-active-meal invariant.
 */
export async function mergeArchive(input: MergeInput): Promise<MergeSummary> {
  const db = await connection();
  const tx = db.transaction(
    [STORES.recipes, STORES.meals, STORES.images],
    'readwrite',
  );
  const recipeStore = tx.objectStore(STORES.recipes);
  const mealStore = tx.objectStore(STORES.meals);
  const imageStore = tx.objectStore(STORES.images);

  let recipesMerged = 0;
  let mealsMerged = 0;
  let imagesMerged = 0;

  for (const incoming of input.recipes) {
    const existing = await result<RecipeRecord | undefined>(
      recipeStore.get(incoming.id),
    );
    if (!existing || incoming.updatedAt > existing.updatedAt) {
      recipeStore.put(incoming);
      recipesMerged += 1;
    }
  }

  for (const incoming of input.meals) {
    const existing = await result<MealRecord | undefined>(
      mealStore.get(incoming.id),
    );
    if (!existing || incoming.updatedAt > existing.updatedAt) {
      mealStore.put(incoming);
      mealsMerged += 1;
    }
  }

  // Enforce single active meal invariant (newest updatedAt active meal wins)
  const allMealRows = await result<MealRecord[]>(mealStore.getAll());
  const activeMeals = allMealRows
    .filter((m) => m.isActive && !m.deletedAt)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  if (activeMeals.length > 1) {
    for (const stale of activeMeals.slice(1)) {
      mealStore.put({ ...stale, isActive: false });
    }
  }

  for (const img of input.images) {
    const existing = await result<ImageRecord | undefined>(
      imageStore.get(img.hash),
    );
    if (!existing) {
      imageStore.put(img);
      imagesMerged += 1;
    }
  }

  await committed(tx);
  return { recipesMerged, mealsMerged, imagesMerged };
}
