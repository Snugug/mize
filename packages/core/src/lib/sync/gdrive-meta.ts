/**
 * Durable Google Drive link/dirty metadata in localStorage, OAuth Client ID lookup,
 * and cross-tab BroadcastChannel coordination.
 * Kept free of auth/API imports so unlinked boots never pull Drive sync chunks.
 */
import { isNativeBridgeAvailable } from '$lib/platform/bridge';
import {
  FEATURE_NATIVE_DRIVE_AUTH,
  IS_NATIVE,
  isFeatureEnabled,
} from '$lib/platform/features';
import type {
  DriveAccountMeta,
  DriveBroadcastMessage,
  DriveState,
} from './gdrive-types';

const META_STORAGE_KEY = 'mize.gdrive.meta.v1';
const CHANNEL_NAME = 'mize-gdrive-sync';

let nativeDriveConfiguredOverride: boolean | null = null;

export function setNativeDriveConfigured(configured: boolean | null): void {
  nativeDriveConfiguredOverride = configured;
}

export function useNativeDriveAuth(): boolean {
  return (
    FEATURE_NATIVE_DRIVE_AUTH &&
    isFeatureEnabled('nativeDriveAuth') &&
    isNativeBridgeAvailable()
  );
}

export function getGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
}

export function isDriveConfigured(): boolean {
  if (IS_NATIVE) {
    if (!useNativeDriveAuth()) return false;
    return nativeDriveConfiguredOverride !== false;
  }
  if (useNativeDriveAuth()) {
    return nativeDriveConfiguredOverride !== false;
  }
  return getGoogleClientId().length > 0;
}

export function createInitialDriveState(): DriveState {
  return {
    configured: false,
    linked: false,
    status: 'disconnected',
    gisReady: false,
    gisError: '',
    email: '',
    lastSyncedAt: null,
    hasPendingChanges: false,
    offline: typeof navigator !== 'undefined' && !navigator.onLine,
    error: '',
    notice: '',
    progress: null,
    lastSummary: null,
    lastSyncWasManual: false,
  };
}

export function createDisconnectedDrivePatch(notice = ''): Partial<DriveState> {
  return {
    linked: false,
    status: 'disconnected',
    email: '',
    lastSyncedAt: null,
    hasPendingChanges: false,
    error: '',
    notice,
    progress: null,
    lastSummary: null,
    lastSyncWasManual: false,
  };
}

function getStorage(): Storage | null {
  try {
    const candidate =
      typeof localStorage !== 'undefined' && typeof localStorage?.getItem === 'function'
        ? localStorage
        : typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function'
          ? window.localStorage
          : null;
    return candidate;
  } catch {
    return null;
  }
}

export function readDriveMeta(): DriveAccountMeta | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(META_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    if (rec.linked !== true) return null;
    return {
      linked: true,
      ...(typeof rec.email === 'string' && rec.email.trim()
        ? { email: rec.email.trim() }
        : {}),
      ...(typeof rec.permissionId === 'string' && rec.permissionId.trim()
        ? { permissionId: rec.permissionId.trim() }
        : {}),
      ...(typeof rec.cookbookFileId === 'string' && rec.cookbookFileId
        ? { cookbookFileId: rec.cookbookFileId }
        : {}),
      ...(typeof rec.lastSyncedRevisionId === 'string' &&
      rec.lastSyncedRevisionId
        ? { lastSyncedRevisionId: rec.lastSyncedRevisionId }
        : {}),
      ...(typeof rec.lastSyncedAt === 'number' &&
      Number.isFinite(rec.lastSyncedAt)
        ? { lastSyncedAt: rec.lastSyncedAt }
        : {}),
      localDirty: rec.localDirty === true,
      mutationSeq:
        typeof rec.mutationSeq === 'number' &&
        Number.isInteger(rec.mutationSeq) &&
        rec.mutationSeq >= 0
          ? rec.mutationSeq
          : 0,
      pendingPhotoSync: rec.pendingPhotoSync === true,
    };
  } catch {
    return null;
  }
}

export function writeDriveMeta(meta: DriveAccountMeta): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function clearDriveMeta(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(META_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function markDriveMetaDirty(): DriveAccountMeta | null {
  const current = readDriveMeta();
  if (!current) return null;
  const next: DriveAccountMeta = {
    ...current,
    localDirty: true,
    mutationSeq: current.mutationSeq + 1,
  };
  writeDriveMeta(next);
  return next;
}

export interface DriveChannelHandle {
  post(msg: DriveBroadcastMessage): void;
  close(): void;
}

export function createDriveBroadcastChannel(
  onMessage: (msg: DriveBroadcastMessage) => void,
): DriveChannelHandle {
  if (typeof BroadcastChannel === 'undefined') {
    return { post: () => {}, close: () => {} };
  }
  try {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    const handler = (event: MessageEvent<unknown>): void => {
      const data = event.data;
      if (data && typeof data === 'object' && 'type' in data) {
        onMessage(data as DriveBroadcastMessage);
      }
    };
    channel.addEventListener('message', handler);
    return {
      post(msg: DriveBroadcastMessage) {
        try {
          channel.postMessage(msg);
        } catch {
          // Channel may already be closed
        }
      },
      close() {
        channel.removeEventListener('message', handler);
        channel.close();
      },
    };
  } catch {
    return { post: () => {}, close: () => {} };
  }
}

export function attachDriveLifecycleListeners(handlers: {
  onOnline: () => void;
  onOffline: () => void;
  onVisible: () => void;
}): () => void {
  const onVisibility = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      handlers.onVisible();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handlers.onOnline);
    window.addEventListener('offline', handlers.onOffline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }
  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handlers.onOnline);
      window.removeEventListener('offline', handlers.onOffline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
  };
}
