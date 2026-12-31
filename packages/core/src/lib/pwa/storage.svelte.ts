/**
 * Persistent storage and quota protection for local-first IndexedDB + image blobs.
 * Requests non-evictable storage via StorageManager.persist(), monitors quota via
 * StorageManager.estimate(), and reclaims only non-essential caches/orphaned blobs
 * on QuotaExceededError.
 */

import { isNativeBridgeAvailable } from '$lib/platform/bridge';
import { FEATURE_NATIVE_DB, isFeatureEnabled } from '$lib/platform/features';
import { nativeRpc } from '$lib/platform/native-rpc';

const RUNTIME_FONT_CACHE = 'typekit-fonts';

function useNativeStorage(): boolean {
  return (
    FEATURE_NATIVE_DB &&
    isFeatureEnabled('nativeDb') &&
    isNativeBridgeAvailable()
  );
}

export const storageState = $state<{
  supported: boolean;
  persisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  quotaError: boolean;
}>({
  supported:
    useNativeStorage() ||
    (typeof navigator !== 'undefined' && Boolean(navigator.storage?.persist)),
  persisted: false,
  usageBytes: null,
  quotaBytes: null,
  quotaError: false,
});

let inFlightPersist: Promise<boolean> | undefined;

export function isQuotaExceededError(err: unknown): boolean {
  if (err instanceof DOMException) {
    return err.name === 'QuotaExceededError';
  }
  if (err instanceof Error) {
    return (
      err.name === 'QuotaExceededError' ||
      /quotaexceeded|quota.*exceeded|storage.*full/i.test(err.message)
    );
  }
  return false;
}

export async function refreshStorageEstimate(): Promise<{
  usage: number;
  quota: number;
} | null> {
  if (useNativeStorage()) {
    try {
      const info = await nativeRpc('db.getStorageInfo', {});
      const usage =
        typeof info.usageBytes === 'number' && Number.isFinite(info.usageBytes)
          ? Math.max(0, info.usageBytes)
          : 0;
      const available =
        typeof info.availableBytes === 'number' &&
        Number.isFinite(info.availableBytes)
          ? Math.max(0, info.availableBytes)
          : 0;
      const quota = usage + available;
      storageState.supported = true;
      storageState.persisted = Boolean(info.persisted);
      storageState.usageBytes = usage;
      storageState.quotaBytes = quota;
      return { usage, quota };
    } catch {
      return null;
    }
  }

  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return null;
  }
  try {
    const est = await navigator.storage.estimate();
    const usage = typeof est.usage === 'number' ? est.usage : 0;
    const quota = typeof est.quota === 'number' ? est.quota : 0;
    storageState.usageBytes = usage;
    storageState.quotaBytes = quota;
    return { usage, quota };
  } catch {
    return null;
  }
}

/**
 * Check persistence and request non-evictable storage if not yet granted.
 * On native builds, queries `db.getStorageInfo()` instead of Web StorageManager.
 */
export async function ensurePersistentStorage(): Promise<boolean> {
  if (useNativeStorage()) {
    storageState.supported = true;
    await refreshStorageEstimate();
    return storageState.persisted;
  }

  if (typeof navigator === 'undefined' || !navigator.storage) {
    return false;
  }
  storageState.supported = Boolean(navigator.storage.persist);

  if (!storageState.persisted && navigator.storage.persist) {
    inFlightPersist ??= (async () => {
      try {
        const already = navigator.storage.persisted
          ? await navigator.storage.persisted()
          : false;
        if (already) {
          storageState.persisted = true;
          return true;
        }
        const granted = await navigator.storage.persist();
        storageState.persisted = Boolean(granted);
        return storageState.persisted;
      } catch {
        return false;
      } finally {
        inFlightPersist = undefined;
      }
    })();
    await inFlightPersist;
  }

  await refreshStorageEstimate();
  return storageState.persisted;
}

/**
 * Attempt safe space recovery on QuotaExceededError without touching live user data:
 * requests persistence, prunes unreferenced image blobs, and clears refetchable
 * runtime font cache.
 */
export async function reclaimSafeStorage(
  pruneOrphans?: () => Promise<number>,
): Promise<boolean> {
  let reclaimed = false;

  if (await ensurePersistentStorage()) {
    reclaimed = true;
  }

  if (pruneOrphans) {
    try {
      const removed = await pruneOrphans();
      if (removed > 0) reclaimed = true;
    } catch {
      // Ignore cleanup errors and continue recovery attempts.
    }
  }

  if (typeof caches !== 'undefined') {
    try {
      if (await caches.delete(RUNTIME_FONT_CACHE)) {
        reclaimed = true;
      }
    } catch {
      // Ignore cache API errors.
    }
  }

  await refreshStorageEstimate();
  return reclaimed;
}

export function initStorageProtection(): () => void {
  void ensurePersistentStorage();

  if (typeof document === 'undefined') return () => {};
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible' && !storageState.persisted) {
      void ensurePersistentStorage();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
