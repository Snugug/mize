/**
 * Lazy-connected RPC client for the IndexedDB Worker with storage persistence request.
 */
import type { WorkerAPI } from './worker';
import { channel, type Post } from './rpc';

type Method = keyof WorkerAPI;
type Args = { [M in Method]: Parameters<WorkerAPI[M]> };
type Value = { [M in Method]: Awaited<ReturnType<WorkerAPI[M]>> }[Method];
type Poster = Post<Method, Args[Method], Value>;

let poster: Poster | undefined;
let persistRequested = false;

function open(): Poster {
  poster ??= channel<Method, Args[Method], Value>(
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
  );
  return poster;
}

function requestPersistenceOnce(): void {
  if (persistRequested) return;
  persistRequested = true;
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }
}

function bind<M extends Method>(method: M, isWrite = false): WorkerAPI[M] {
  return (async (...args: Args[M]) => {
    if (isWrite) requestPersistenceOnce();
    return open()(method, args);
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
  setActiveMeal: bind('setActiveMeal', true),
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
};
