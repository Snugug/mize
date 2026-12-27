/**
 * LWW archive merging (recipes, meals, images, global grocery list, cook sessions) and orphan image cleanup.
 */
import {
  effectiveHistoryForMerge,
  mergeRecipeHistory,
} from '$lib/recipe/history';
import type {
  CookSessionRecord,
  GroceryListRecord,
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
  grocery?: GroceryListRecord;
  sessions?: CookSessionRecord[];
}

/**
 * Non-destructively merge incoming recipes, meals, images, grocery list, and cook sessions using LWW timestamps.
 */
export async function mergeArchive(input: MergeInput): Promise<MergeSummary> {
  const db = await connection();
  const tx = db.transaction(
    [STORES.recipes, STORES.meals, STORES.images, STORES.grocery, STORES.sessions],
    'readwrite',
  );
  const recipeStore = tx.objectStore(STORES.recipes);
  const mealStore = tx.objectStore(STORES.meals);
  const imageStore = tx.objectStore(STORES.images);
  const groceryStore = tx.objectStore(STORES.grocery);
  const sessionStore = tx.objectStore(STORES.sessions);

  let recipesMerged = 0;
  let mealsMerged = 0;
  let imagesMerged = 0;
  let groceryMerged = false;
  let sessionsMerged = 0;

  for (const incoming of input.recipes) {
    const existing = await result<RecipeRecord | undefined>(
      recipeStore.get(incoming.id),
    );
    if (!existing) {
      if (incoming.deletedAt !== undefined && 'history' in incoming) {
        const { history: _stripped, ...cleanTomb } = incoming;
        recipeStore.put(cleanTomb);
      } else {
        recipeStore.put(incoming);
      }
      recipesMerged += 1;
      continue;
    }

    const incomingWins =
      incoming.updatedAt > existing.updatedAt ||
      (incoming.updatedAt === existing.updatedAt &&
        Boolean(incoming.deletedAt) &&
        !existing.deletedAt);
    const winner = incomingWins ? incoming : existing;
    const loser = incomingWins ? existing : incoming;

    if (winner.deletedAt !== undefined) {
      if (incomingWins) {
        const { history: _stripped, ...cleanTomb } = winner;
        recipeStore.put(cleanTomb);
        recipesMerged += 1;
      }
      continue;
    }

    const eitherHasHistory = Boolean(
      existing.history?.length || incoming.history?.length,
    );
    if (!eitherHasHistory) {
      if (incomingWins) {
        recipeStore.put(incoming);
        recipesMerged += 1;
      }
      continue;
    }

    const mergedHistory = mergeRecipeHistory(
      effectiveHistoryForMerge(winner),
      effectiveHistoryForMerge(loser),
    );
    const existingHist = existing.history ?? [];
    const historyChanged = Boolean(
      mergedHistory &&
        (mergedHistory.length !== existingHist.length ||
          mergedHistory.some((r, idx) => {
            const cur = existingHist[idx];
            return (
              !cur ||
              cur.id !== r.id ||
              (cur.comment ?? '') !== (r.comment ?? '')
            );
          })),
    );

    if (incomingWins || historyChanged) {
      const next: RecipeRecord = { ...winner };
      if (mergedHistory && mergedHistory.length > 0) {
        next.history = mergedHistory;
      } else {
        delete next.history;
      }
      recipeStore.put(next);
      recipesMerged += 1;
    }
  }

  for (const incoming of input.meals) {
    const existing = await result<MealRecord | undefined>(
      mealStore.get(incoming.id),
    );
    const shouldWrite =
      !existing ||
      incoming.updatedAt > existing.updatedAt ||
      (incoming.updatedAt === existing.updatedAt &&
        Boolean(incoming.deletedAt) &&
        !existing.deletedAt);
    if (shouldWrite) {
      mealStore.put(incoming);
      mealsMerged += 1;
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

  if (input.grocery && input.grocery.updatedAt > 0) {
    const existing = await result<GroceryListRecord | undefined>(
      groceryStore.get('global'),
    );
    if (!existing || input.grocery.updatedAt > existing.updatedAt) {
      groceryStore.put(input.grocery);
      groceryMerged = true;
    }
  }

  for (const incoming of input.sessions ?? []) {
    if (incoming.updatedAt <= 0) continue;
    const existing = await result<CookSessionRecord | undefined>(
      sessionStore.get(incoming.key),
    );
    if (!existing || incoming.updatedAt > existing.updatedAt) {
      sessionStore.put(incoming);
      sessionsMerged += 1;
    }
  }

  await committed(tx);
  return {
    recipesMerged,
    mealsMerged,
    imagesMerged,
    groceryMerged,
    sessionsMerged,
  };
}

/**
 * Remove image blobs that are no longer referenced by any live recipe or draft.
 */
export async function pruneOrphanImages(): Promise<number> {
  const db = await connection();
  const tx = db.transaction(
    [STORES.recipes, STORES.drafts, STORES.images],
    'readwrite',
  );
  const [recipes, drafts, imageKeys] = await Promise.all([
    result<RecipeRecord[]>(tx.objectStore(STORES.recipes).getAll()),
    result<RecipeDraftRecord[]>(tx.objectStore(STORES.drafts).getAll()),
    result<IDBValidKey[]>(tx.objectStore(STORES.images).getAllKeys()),
  ]);

  const keep = new Set<string>();
  for (const r of recipes) {
    if (r.deletedAt) continue;
    if (r.imageHash) keep.add(r.imageHash);
    for (const rev of r.history ?? []) {
      if (rev.snapshot.imageHash) keep.add(rev.snapshot.imageHash);
    }
  }
  for (const d of drafts) {
    if (d.imageHash) keep.add(d.imageHash);
  }

  const imageStore = tx.objectStore(STORES.images);
  let removed = 0;
  for (const key of imageKeys) {
    const hash = String(key);
    if (!keep.has(hash)) {
      imageStore.delete(key);
      removed += 1;
    }
  }

  await committed(tx);
  return removed;
}
