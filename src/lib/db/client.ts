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
import type { ImageRecord } from '$lib/types';
import type { MergeInput } from './operations';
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

function estimateWriteBytes(method: Method, args: unknown[]): number {
  if (method === 'putImage') {
    const img = args[0] as ImageRecord | undefined;
    return (img?.blob?.size ?? 0) + 16 * 1024 * 1024;
  }
  if (method === 'mergeArchive') {
    const input = args[0] as MergeInput | undefined;
    const imgBytes =
      input?.images?.reduce((sum, img) => sum + (img.blob?.size ?? 0), 0) ?? 0;
    return imgBytes + 32 * 1024 * 1024;
  }
  return 0;
}

function bind<M extends Method>(method: M, isWrite = false): WorkerAPI[M] {
  return (async (...args: Args[M]) => {
    const minFreeBytes = isWrite ? estimateWriteBytes(method, args) : 0;
    if (isWrite) {
      if (minFreeBytes > 0) {
        await ensurePersistentStorage(minFreeBytes);
      } else {
        void ensurePersistentStorage();
      }
    }

    try {
      const res = await open()(method, args);
      if (isWrite) {
        storageState.quotaError = false;
        if (minFreeBytes > 0) void refreshStorageEstimate();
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
  mergeArchive: bind('mergeArchive', true),
  pruneOrphanImages: bind('pruneOrphanImages'),
};
