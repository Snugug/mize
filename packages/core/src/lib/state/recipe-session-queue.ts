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
  entryKey: string,
): Promise<CookSessionRecord | undefined> {
  const key = `recipe:${entryKey}`;
  return enqueueSession(key, () => database.getSession(key));
}

export function writeRecipeSession(record: CookSessionRecord): Promise<void> {
  const plain: CookSessionRecord = structuredClone(record);
  return enqueueSession(plain.key, () => database.putSession(plain));
}

export function mirrorRecipeSession(
  entryKey: string,
  patch: {
    scale?: number;
    checkedShopKeys?: string[];
    excludedOptionalGroupIds?: string[];
  },
): Promise<void> {
  const key = `recipe:${entryKey}`;
  return enqueueSession(key, async () => {
    const existing = await database.getSession(key);
    const excluded =
      patch.excludedOptionalGroupIds !== undefined
        ? patch.excludedOptionalGroupIds
        : existing?.excludedOptionalGroupIds;
    const next: CookSessionRecord = {
      key,
      scale: patch.scale ?? existing?.scale ?? 1,
      checkedIngredientIds: existing?.checkedIngredientIds ?? [],
      checkedGroupIds: existing?.checkedGroupIds ?? [],
      checkedShopKeys: patch.checkedShopKeys ?? existing?.checkedShopKeys ?? [],
      ...(excluded && excluded.length > 0
        ? { excludedOptionalGroupIds: [...excluded] }
        : {}),
      updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
    };
    await database.putSession(next);
  });
}
