/**
 * Lazy-connected RPC client for the IndexedDB Worker (or native SQLite bridge
 * on iOS/Android) with persistent storage requests, QuotaExceededError recovery,
 * and syncable mutation notifications.
 */
import { isNativeBridgeAvailable } from '$lib/platform/bridge';
import { FEATURE_NATIVE_DB, isFeatureEnabled } from '$lib/platform/features';
import {
  ensurePersistentStorage,
  isQuotaExceededError,
  reclaimSafeStorage,
  refreshStorageEstimate,
  storageState,
} from '$lib/pwa/storage.svelte';
import type { MergeSummary } from '$lib/types';
import { createNativeDatabaseClient } from './native-client';
import { channel, type Post } from './rpc';
import type { WorkerAPI } from './worker';

export type DatabaseClient = WorkerAPI & {
  mergeArchiveRemote: WorkerAPI['mergeArchive'];
};

type Method = keyof WorkerAPI;
type Args = { [M in Method]: Parameters<WorkerAPI[M]> };
type Value = { [M in Method]: Awaited<ReturnType<WorkerAPI[M]>> }[Method];
type Poster = Post<Method, Args[Method], Value>;

let poster: Poster | undefined;
let nativeClient: DatabaseClient | undefined;
const mutationListeners = new Set<() => void>();

export function onCookbookMutated(listener: () => void): () => void {
  mutationListeners.add(listener);
  return () => {
    mutationListeners.delete(listener);
  };
}

function notifyCookbookMutated(): void {
  for (const listener of mutationListeners) {
    try {
      listener();
    } catch {
      // Isolate subscriber errors from database writes
    }
  }
}

function hasMergedChanges(res: unknown): boolean {
  if (!res || typeof res !== 'object') return false;
  const s = res as Partial<MergeSummary>;
  return (
    (s.recipesMerged ?? 0) > 0 ||
    (s.mealsMerged ?? 0) > 0 ||
    (s.imagesMerged ?? 0) > 0 ||
    Boolean(s.groceryMerged) ||
    (s.sessionsMerged ?? 0) > 0
  );
}

function getNativeDbClient(): DatabaseClient | null {
  if (
    !FEATURE_NATIVE_DB ||
    !isFeatureEnabled('nativeDb') ||
    !isNativeBridgeAvailable()
  ) {
    return null;
  }
  nativeClient ??= createNativeDatabaseClient({
    notifyMutation: notifyCookbookMutated,
  });
  return nativeClient;
}

function open(): Poster {
  poster ??= channel<Method, Args[Method], Value>(
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
  );
  return poster;
}

function bind<M extends Method>(
  method: M,
  isWrite = false,
  notifyMutation = false,
): WorkerAPI[M] {
  return (async (...args: Args[M]) => {
    if (FEATURE_NATIVE_DB) {
      const native = getNativeDbClient();
      if (native) {
        const fn = (
          method === 'mergeArchive' && !notifyMutation
            ? native.mergeArchiveRemote
            : native[method]
        ) as (...params: Args[M]) => Promise<Value>;
        return fn(...args);
      }
    }

    if (isWrite) {
      void ensurePersistentStorage();
    }

    const finalize = (res: Value): Value => {
      if (isWrite) {
        storageState.quotaError = false;
        if (method === 'putImage' || method === 'mergeArchive') {
          void refreshStorageEstimate();
        }
      }
      if (
        notifyMutation &&
        (method !== 'mergeArchive' || hasMergedChanges(res))
      ) {
        notifyCookbookMutated();
      }
      return res;
    };

    try {
      return finalize(await open()(method, args));
    } catch (err) {
      if (!isWrite || !isQuotaExceededError(err)) throw err;

      await reclaimSafeStorage(
        () => open()('pruneOrphanImages', []) as Promise<number>,
      );
      try {
        return finalize(await open()(method, args));
      } catch (retryErr) {
        if (isQuotaExceededError(retryErr)) {
          storageState.quotaError = true;
        }
        throw retryErr;
      }
    }
  }) as WorkerAPI[M];
}

export const database: DatabaseClient = {
  allRecipes: bind('allRecipes'),
  getRecipe: bind('getRecipe'),
  putRecipe: bind('putRecipe', true, true),
  deleteRecipe: bind('deleteRecipe', true, true),
  allMeals: bind('allMeals'),
  getMeal: bind('getMeal'),
  putMeal: bind('putMeal', true, true),
  deleteMeal: bind('deleteMeal', true, true),
  allSessions: bind('allSessions'),
  getSession: bind('getSession'),
  putSession: bind('putSession', true, true),
  deleteSession: bind('deleteSession', true, true),
  getDraft: bind('getDraft'),
  putDraft: bind('putDraft', true),
  deleteDraft: bind('deleteDraft', true),
  allDraftKeys: bind('allDraftKeys'),
  getImage: bind('getImage'),
  putImage: bind('putImage', true),
  allImageHashes: bind('allImageHashes'),
  getImagesByHashes: bind('getImagesByHashes'),
  getGroceryList: bind('getGroceryList'),
  putGroceryList: bind('putGroceryList', true, true),
  mergeArchive: bind('mergeArchive', true, true),
  mergeArchiveRemote: bind('mergeArchive', true, false),
  pruneOrphanImages: bind('pruneOrphanImages'),
  hasSecret: bind('hasSecret'),
  putSecret: bind('putSecret', true),
  getSecret: bind('getSecret'),
  deleteSecret: bind('deleteSecret', true),
};
