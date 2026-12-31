/**
 * Native SQLite DatabaseClient adapter backed by `db.*` JSON-RPC bridge calls.
 * Handles `ImageRecord.blob <-> SerializedImageRecord.base64` (raw RFC 4648 base64),
 * wire `null -> undefined` conversion, QuotaExceededError orphan pruning recovery,
 * and `onCookbookMutated` notifications (skipped for `mergeArchiveRemote`).
 */
import { nativeRpc } from '$lib/platform/native-rpc';
import {
  isQuotaExceededError,
  reclaimSafeStorage,
  refreshStorageEstimate,
  storageState,
} from '$lib/pwa/storage.svelte';
import { base64ToBytes, bytesToBase64 } from '$lib/sync/secret';
import type {
  ImageRecord,
  MergeSummary,
  SerializedImageRecord,
} from '$lib/types';
import type { DatabaseClient } from './client';
import type { MergeInput } from './maintenance';

export async function serializeImageRecord(
  image: ImageRecord,
): Promise<SerializedImageRecord> {
  const bytes = new Uint8Array(await image.blob.arrayBuffer());
  return {
    hash: image.hash,
    base64: bytesToBase64(bytes),
    mimeType: image.mimeType,
    width: image.width,
    height: image.height,
    byteLength: bytes.byteLength,
  };
}

export function deserializeImageRecord(
  rec: SerializedImageRecord,
): ImageRecord {
  const bytes = base64ToBytes(rec.base64);
  return {
    hash: rec.hash,
    blob: new Blob([bytes], { type: rec.mimeType }),
    mimeType: rec.mimeType,
    width: rec.width,
    height: rec.height,
    byteLength: bytes.byteLength,
  };
}

function hasMergedChanges(summary: MergeSummary): boolean {
  return (
    summary.recipesMerged > 0 ||
    summary.mealsMerged > 0 ||
    summary.imagesMerged > 0 ||
    Boolean(summary.groceryMerged) ||
    (summary.sessionsMerged ?? 0) > 0
  );
}

export interface NativeDbHooks {
  notifyMutation: () => void;
}

async function runWrite<T>(
  op: () => Promise<T>,
  options: {
    refreshEstimate?: boolean;
    notifyMutation?: boolean;
    shouldNotify?: (res: T) => boolean;
    hooks: NativeDbHooks;
  },
): Promise<T> {
  const finalize = (res: T): T => {
    storageState.quotaError = false;
    if (options.refreshEstimate) {
      void refreshStorageEstimate();
    }
    if (
      options.notifyMutation &&
      (!options.shouldNotify || options.shouldNotify(res))
    ) {
      options.hooks.notifyMutation();
    }
    return res;
  };

  try {
    return finalize(await op());
  } catch (err) {
    if (!isQuotaExceededError(err)) throw err;
    await reclaimSafeStorage(() => nativeRpc('db.pruneOrphanImages', {}));
    try {
      return finalize(await op());
    } catch (retryErr) {
      if (isQuotaExceededError(retryErr)) {
        storageState.quotaError = true;
      }
      throw retryErr;
    }
  }
}

export function createNativeDatabaseClient(
  hooks: NativeDbHooks,
): DatabaseClient {
  async function runMerge(
    input: MergeInput,
    notifyMutation: boolean,
  ): Promise<MergeSummary> {
    const serializedImages = await Promise.all(
      input.images.map(serializeImageRecord),
    );
    return runWrite(
      () =>
        nativeRpc('db.mergeArchive', {
          recipes: input.recipes,
          meals: input.meals,
          images: serializedImages,
          ...(input.grocery ? { grocery: input.grocery } : {}),
          ...(input.sessions ? { sessions: input.sessions } : {}),
        }),
      {
        refreshEstimate: true,
        notifyMutation,
        shouldNotify: hasMergedChanges,
        hooks,
      },
    );
  }

  return {
    allRecipes(includeDeleted = false) {
      return nativeRpc('db.allRecipes', { includeDeleted });
    },
    async getRecipe(id) {
      const rec = await nativeRpc('db.getRecipe', { id });
      return rec ?? undefined;
    },
    async putRecipe(recipe) {
      await runWrite(() => nativeRpc('db.putRecipe', { recipe }), {
        notifyMutation: true,
        hooks,
      });
    },
    async deleteRecipe(id, now) {
      await runWrite(
        () =>
          nativeRpc('db.deleteRecipe', {
            id,
            ...(now !== undefined ? { now } : {}),
          }),
        {
          notifyMutation: true,
          hooks,
        },
      );
    },
    allMeals(includeDeleted = false) {
      return nativeRpc('db.allMeals', { includeDeleted });
    },
    async getMeal(id) {
      const rec = await nativeRpc('db.getMeal', { id });
      return rec ?? undefined;
    },
    async putMeal(meal) {
      await runWrite(() => nativeRpc('db.putMeal', { meal }), {
        notifyMutation: true,
        hooks,
      });
    },
    async deleteMeal(id, now) {
      await runWrite(
        () =>
          nativeRpc('db.deleteMeal', {
            id,
            ...(now !== undefined ? { now } : {}),
          }),
        {
          notifyMutation: true,
          hooks,
        },
      );
    },
    allSessions() {
      return nativeRpc('db.allSessions', {});
    },
    async getSession(key) {
      const rec = await nativeRpc('db.getSession', { key });
      return rec ?? undefined;
    },
    async putSession(session) {
      await runWrite(() => nativeRpc('db.putSession', { session }), {
        notifyMutation: true,
        hooks,
      });
    },
    async deleteSession(key) {
      await runWrite(() => nativeRpc('db.deleteSession', { key }), {
        notifyMutation: true,
        hooks,
      });
    },
    async getDraft(key) {
      const rec = await nativeRpc('db.getDraft', { key });
      return rec ?? undefined;
    },
    async putDraft(draft) {
      await runWrite(() => nativeRpc('db.putDraft', { draft }), {
        notifyMutation: false,
        hooks,
      });
    },
    async deleteDraft(key) {
      await runWrite(() => nativeRpc('db.deleteDraft', { key }), {
        notifyMutation: false,
        hooks,
      });
    },
    allDraftKeys() {
      return nativeRpc('db.allDraftKeys', {});
    },
    async getImage(hash) {
      const rec = await nativeRpc('db.getImage', { hash });
      return rec ? deserializeImageRecord(rec) : undefined;
    },
    async putImage(image) {
      const serialized = await serializeImageRecord(image);
      await runWrite(() => nativeRpc('db.putImage', { image: serialized }), {
        refreshEstimate: true,
        notifyMutation: false,
        hooks,
      });
    },
    allImageHashes() {
      return nativeRpc('db.allImageHashes', {});
    },
    async getImagesByHashes(hashes) {
      if (hashes.length === 0) return [];
      const recs = await nativeRpc('db.getImagesByHashes', { hashes });
      return recs.map(deserializeImageRecord);
    },
    async getGroceryList() {
      const rec = await nativeRpc('db.getGroceryList', {});
      return rec ?? undefined;
    },
    async putGroceryList(grocery) {
      await runWrite(() => nativeRpc('db.putGroceryList', { grocery }), {
        notifyMutation: true,
        hooks,
      });
    },
    mergeArchive(input) {
      return runMerge(input, true);
    },
    mergeArchiveRemote(input) {
      return runMerge(input, false);
    },
    pruneOrphanImages() {
      return nativeRpc('db.pruneOrphanImages', {});
    },
    hasSecret(name) {
      return nativeRpc('db.hasSecret', { name });
    },
    putSecret(name, plaintext) {
      return runWrite(() => nativeRpc('db.putSecret', { name, plaintext }), {
        notifyMutation: false,
        hooks,
      });
    },
    async getSecret(name) {
      const value = await nativeRpc('db.getSecret', { name });
      return value ?? undefined;
    },
    async deleteSecret(name) {
      await runWrite(() => nativeRpc('db.deleteSecret', { name }), {
        notifyMutation: false,
        hooks,
      });
    },
  };
}
