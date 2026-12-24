/**
 * Lazy-connected RPC client for the IndexedDB Worker with persistent storage
 * requests and QuotaExceededError recovery.
 */
import {
  ensurePersistentStorage,
  isQuotaExceededError,
  reclaimSafeStorage,
  refreshStorageEstimate,
  storageState,
} from '$lib/pwa/storage.svelte';
import type { WorkerAPI } from './worker';
import { channel, type Post } from './rpc';

type Method = keyof WorkerAPI;
type Args = { [M in Method]: Parameters<WorkerAPI[M]> };
type Value = { [M in Method]: Awaited<ReturnType<WorkerAPI[M]>> }[Method];
type Poster = Post<Method, Args[Method], Value>;

let poster: Poster | undefined;

function open(): Poster {
  poster ??= channel<Method, Args[Method], Value>(
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
  );
  return poster;
}

function bind<M extends Method>(method: M, isWrite = false): WorkerAPI[M] {
  return (async (...args: Args[M]) => {
    if (isWrite) {
      void ensurePersistentStorage();
    }

    try {
      const res = await open()(method, args);
      if (isWrite) {
        storageState.quotaError = false;
        if (method === 'putImage' || method === 'mergeArchive') {
          void refreshStorageEstimate();
        }
      }
      return res;
    } catch (err) {
      if (!isWrite || !isQuotaExceededError(err)) throw err;

      await reclaimSafeStorage(
        () => open()('pruneOrphanImages', []) as Promise<number>,
      );
      try {
        const retryRes = await open()(method, args);
        storageState.quotaError = false;
        void refreshStorageEstimate();
        return retryRes;
      } catch (retryErr) {
        if (isQuotaExceededError(retryErr)) {
          storageState.quotaError = true;
        }
        throw retryErr;
      }
    }
  }) as WorkerAPI[M];
}

export const database: WorkerAPI = {
  allRecipes: bind('allRecipes'),
  getRecipe: bind('getRecipe'),
  putRecipe: bind('putRecipe', true),
  deleteRecipe: bind('deleteRecipe', true),
  allMeals: bind('allMeals'),
  getMeal: bind('getMeal'),
  putMeal: bind('putMeal', true),
  deleteMeal: bind('deleteMeal', true),
  getSession: bind('getSession'),
  putSession: bind('putSession', true),
  deleteSession: bind('deleteSession', true),
  getDraft: bind('getDraft'),
  putDraft: bind('putDraft', true),
  deleteDraft: bind('deleteDraft', true),
  allDraftKeys: bind('allDraftKeys'),
  getImage: bind('getImage'),
  putImage: bind('putImage', true),
  allImageHashes: bind('allImageHashes'),
  getImagesByHashes: bind('getImagesByHashes'),
  getGroceryList: bind('getGroceryList'),
  putGroceryList: bind('putGroceryList', true),
  mergeArchive: bind('mergeArchive', true),
  pruneOrphanImages: bind('pruneOrphanImages'),
  hasSecret: bind('hasSecret'),
  putSecret: bind('putSecret', true),
  getSecret: bind('getSecret'),
  deleteSecret: bind('deleteSecret', true),
};
