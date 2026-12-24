/**
 * Per-key serialized IndexedDB queue for standalone `recipe:*` CookSessionRecord reads/writes,
 * preventing concurrent read-modify-write races between RecipeView and grocery mirroring.
 */
import { database } from '$lib/db/client';
import type { CookSessionRecord } from '$lib/types';

const sessionQueues = new Map<string, Promise<unknown>>();

function enqueueSession<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = sessionQueues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const settled = next.finally(() => {
    if (sessionQueues.get(key) === settled) {
      sessionQueues.delete(key);
    }
  });
  sessionQueues.set(key, settled);
  return next;
}

export function readRecipeSession(
  recipeId: string,
): Promise<CookSessionRecord | undefined> {
  const key = `recipe:${recipeId}`;
  return enqueueSession(key, () => database.getSession(key));
}

export function writeRecipeSession(record: CookSessionRecord): Promise<void> {
  const plain: CookSessionRecord = structuredClone(record);
  return enqueueSession(plain.key, () => database.putSession(plain));
}

export function mirrorRecipeSession(
  recipeId: string,
  patch: { scale?: number; checkedShopKeys?: string[] },
): Promise<void> {
  const key = `recipe:${recipeId}`;
  return enqueueSession(key, async () => {
    const existing = await database.getSession(key);
    const next: CookSessionRecord = {
      key,
      scale: patch.scale ?? existing?.scale ?? 1,
      checkedIngredientIds: existing?.checkedIngredientIds ?? [],
      checkedGroupIds: existing?.checkedGroupIds ?? [],
      checkedShopKeys: patch.checkedShopKeys ?? existing?.checkedShopKeys ?? [],
      updatedAt: Date.now(),
    };
    await database.putSession(next);
  });
}
