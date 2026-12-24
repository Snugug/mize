/**
 * Persistent storage and quota protection for local-first IndexedDB + image blobs.
 * Requests non-evictable storage via StorageManager.persist(), monitors quota via
 * StorageManager.estimate(), requests extra quota where supported, and reclaims
 * only non-essential caches/orphaned blobs on QuotaExceededError.
 */

interface LegacyQuotaStorage {
  requestQuota?: (
    bytes: number,
    onSuccess: (grantedBytes: number) => void,
    onError?: (err: unknown) => void,
  ) => void;
}

const MIN_EXTRA_HEADROOM = 64 * 1024 * 1024;
const RUNTIME_FONT_CACHE = 'typekit-fonts';

export const storageState = $state<{
  supported: boolean;
  persisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  quotaError: boolean;
}>({
  supported:
    typeof navigator !== 'undefined' && Boolean(navigator.storage?.persist),
  persisted: false,
  usageBytes: null,
  quotaBytes: null,
  quotaError: false,
});

let inFlightPersist: Promise<boolean> | undefined;

export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException) {
    return (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014
    );
  }
  if (typeof err === 'object') {
    const rec = err as { name?: unknown; code?: unknown; message?: unknown };
    if (
      rec.name === 'QuotaExceededError' ||
      rec.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      rec.code === 22 ||
      rec.code === 1014
    ) {
      return true;
    }
    if (
      typeof rec.message === 'string' &&
      /quotaexceeded|quota.*exceeded|storage.*full/i.test(rec.message)
    ) {
      return true;
    }
  }
  return false;
}

export async function refreshStorageEstimate(): Promise<{
  usage: number;
  quota: number;
} | null> {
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

async function requestLegacyPersistentQuota(targetBytes: number): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const legacy = (
    navigator as Navigator & { webkitPersistentStorage?: LegacyQuotaStorage }
  ).webkitPersistentStorage;
  if (!legacy?.requestQuota) return false;

  return new Promise<boolean>((resolve) => {
    try {
      legacy.requestQuota!(
        targetBytes,
        (granted) => resolve(granted >= targetBytes),
        () => resolve(false),
      );
    } catch {
      resolve(false);
    }
  });
}

export async function requestExtraSpaceIfNeeded(
  minFreeBytes: number,
): Promise<boolean> {
  const est = await refreshStorageEstimate();
  if (!est) return false;
  const free = Math.max(0, est.quota - est.usage);
  if (free >= minFreeBytes) return true;

  const targetBytes = Math.max(
    est.quota * 2,
    est.usage + minFreeBytes + MIN_EXTRA_HEADROOM,
  );
  const granted = await requestLegacyPersistentQuota(targetBytes);
  await refreshStorageEstimate();
  return granted;
}

/**
 * Check persistence and request non-evictable storage if not yet granted.
 * Retries cleanly on later calls/writes if a browser previously declined before
 * installation or user interaction.
 */
export async function ensurePersistentStorage(
  minFreeBytes = 0,
): Promise<boolean> {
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

  if (minFreeBytes > 0) {
    await requestExtraSpaceIfNeeded(minFreeBytes);
  } else {
    await refreshStorageEstimate();
  }

  return storageState.persisted;
}

/**
 * Attempt safe space recovery on QuotaExceededError without touching live user data:
 * requests persistence/extra quota, prunes unreferenced image blobs, and clears
 * refetchable runtime font cache.
 */
export async function reclaimSafeStorage(
  pruneOrphans?: () => Promise<number>,
): Promise<boolean> {
  let reclaimed = false;

  if (await ensurePersistentStorage(MIN_EXTRA_HEADROOM)) {
    reclaimed = true;
  }
  if (await requestExtraSpaceIfNeeded(MIN_EXTRA_HEADROOM)) {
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
