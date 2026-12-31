/**
 * Reactive Svelte 5 Google Drive sync store, debounced auto-sync scheduler,
 * multi-tab BroadcastChannel coordination, and epoch-guarded lifecycle.
 * Keeps ZERO static imports from gdrive-auth/api/catalog/sync/connect/runner
 * so unlinked boots never bundle or parse Drive sync code.
 */
import { database, onCookbookMutated } from '$lib/db/client';
import {
  attachDriveLifecycleListeners,
  clearDriveMeta,
  createDisconnectedDrivePatch,
  createDriveBroadcastChannel,
  createInitialDriveState,
  isDriveConfigured,
  markDriveMetaDirty,
  readDriveMeta,
  setNativeDriveConfigured,
  useNativeDriveAuth,
  writeDriveMeta,
  type DriveChannelHandle,
} from './gdrive-meta';
import { getLoadedDriveAuth, loadDriveRuntime } from './gdrive-runtime';
import type {
  DriveAccountMeta,
  DriveBroadcastMessage,
  DriveState,
  DriveSyncStatus,
} from './gdrive-types';

const DEBOUNCE_MS = 1_000;
const VISIBILITY_THROTTLE_MS = 60_000;

export const driveState = $state<DriveState>(createInitialDriveState());

let cachedToken: { accessToken: string; expiresAt: number } | null = null;
let channel: DriveChannelHandle | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
let activeAbort: AbortController | null = null;
let sessionEpoch = 0;
let autoSyncPausedForQuota = false;
let gisLoadInFlight: Promise<void> | null = null;

function clearDebounce(): void {
  if (debounceTimer !== undefined) {
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
  }
}

function isLocalTokenFresh(now = Date.now()): boolean {
  return Boolean(
    cachedToken &&
      cachedToken.accessToken &&
      cachedToken.expiresAt - now > 120_000,
  );
}

function resetInMemoryDisconnected(notice = ''): void {
  sessionEpoch += 1;
  clearDebounce();
  activeAbort?.abort();
  activeAbort = null;
  cachedToken = null;
  autoSyncPausedForQuota = false;
  Object.assign(driveState, createDisconnectedDrivePatch(notice));
}

function scheduleDebouncedSync(): void {
  clearDebounce();
  if (
    !driveState.configured ||
    !driveState.linked ||
    driveState.offline ||
    driveState.status === 'deleting' ||
    autoSyncPausedForQuota ||
    (!isLocalTokenFresh() && !useNativeDriveAuth())
  ) {
    return;
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = undefined;
    void syncGoogleDriveNow({ background: true });
  }, DEBOUNCE_MS);
}

async function handleBroadcastMessage(msg: DriveBroadcastMessage): Promise<void> {
  if (msg.type === 'disconnected') {
    resetInMemoryDisconnected();
    return;
  }
  if (msg.type === 'dirty') {
    if (driveState.linked) driveState.hasPendingChanges = true;
    return;
  }
  const { runner } = await loadDriveRuntime();
  await runner.applyDriveBroadcast(msg, {
    isLinked: () => driveState.linked,
    getStatus: () => driveState.status,
    resetDisconnected: resetInMemoryDisconnected,
    setToken: (t) => {
      cachedToken = t;
    },
    setQuotaPaused: (p) => {
      autoSyncPausedForQuota = p;
    },
    patchState: (patch) => {
      Object.assign(driveState, patch);
    },
  });
}

export function prepareGoogleSignIn(): Promise<void> {
  driveState.configured = isDriveConfigured();
  if (!driveState.configured || driveState.offline) return Promise.resolve();
  if (gisLoadInFlight) return gisLoadInFlight;
  driveState.gisError = '';
  gisLoadInFlight = (async () => {
    try {
      const { auth } = await loadDriveRuntime();
      await auth.preloadGis();
      driveState.configured = isDriveConfigured();
      driveState.gisReady = auth.isGisReady();
    } catch {
      driveState.configured = isDriveConfigured();
      driveState.gisReady = false;
      driveState.gisError = driveState.configured
        ? 'Could not load Google sign-in.'
        : '';
    } finally {
      gisLoadInFlight = null;
    }
  })();
  return gisLoadInFlight;
}

async function completeAuthFlow(
  tokenPromise: Promise<{ accessToken: string; expiresAt: number; email?: string }>,
  mode: 'connect' | 'reconnect',
  priorMeta: DriveAccountMeta | null,
): Promise<void> {
  const startEpoch = ++sessionEpoch;
  const { auth, api, connect, lock } = await loadDriveRuntime();
  await connect.runConnectFlow({
    tokenPromise,
    mode,
    priorMeta,
    startEpoch,
    getEpoch: () => sessionEpoch,
    api: api.createDriveApiClient(),
    saveToken: auth.saveCachedToken,
    formatError: lock.formatDriveError,
    onStatus: (patch) => {
      Object.assign(driveState, patch);
    },
    onVerified: async (verified) => {
      cachedToken = verified.token;
      autoSyncPausedForQuota = false;
      writeDriveMeta(verified.meta);
      Object.assign(driveState, {
        linked: true,
        email: verified.meta.email ?? '',
        hasPendingChanges: verified.meta.localDirty,
        status: 'connected' as DriveSyncStatus,
      });
      if (verified.persisted) channel?.post({ type: 'token_updated' });
      await syncGoogleDriveNow({ background: false, force: true });
    },
  });
}

export function connectGoogleDrive(): Promise<void> {
  if (useNativeDriveAuth()) {
    return loadDriveRuntime().then(({ auth }) =>
      completeAuthFlow(
        auth.requestDriveToken({ prompt: 'select_account' }),
        'connect',
        null,
      ),
    );
  }
  const auth = getLoadedDriveAuth();
  if (!auth?.isGisReady()) {
    driveState.error = 'Could not load Google sign-in.';
    return Promise.resolve();
  }
  return completeAuthFlow(
    auth.requestDriveToken({ prompt: 'select_account' }),
    'connect',
    null,
  );
}

export function reconnectGoogleDrive(): Promise<void> {
  const priorMeta = readDriveMeta();
  if (useNativeDriveAuth()) {
    return loadDriveRuntime().then(({ auth }) =>
      completeAuthFlow(
        auth.requestDriveToken({ prompt: '', loginHint: priorMeta?.email }),
        'reconnect',
        priorMeta,
      ),
    );
  }
  const auth = getLoadedDriveAuth();
  if (!auth?.isGisReady()) {
    driveState.error = 'Could not load Google sign-in.';
    return Promise.resolve();
  }
  return completeAuthFlow(
    auth.requestDriveToken({ prompt: '', loginHint: priorMeta?.email }),
    'reconnect',
    priorMeta,
  );
}

export async function syncGoogleDriveNow(options?: {
  background?: boolean;
  force?: boolean;
}): Promise<void> {
  const meta = readDriveMeta();
  if (!driveState.configured || !meta?.linked || driveState.offline) return;
  const { runner } = await loadDriveRuntime();
  await runner.executeDriveSync(
    {
      getEpoch: () => sessionEpoch,
      getToken: () => cachedToken,
      setToken: (t) => {
        cachedToken = t;
      },
      setActiveAbort: (c) => {
        activeAbort = c;
      },
      getChannel: () => channel,
      isQuotaPaused: () => autoSyncPausedForQuota,
      setQuotaPaused: (p) => {
        autoSyncPausedForQuota = p;
      },
      scheduleFollowUp: scheduleDebouncedSync,
      patchState: (patch) => {
        Object.assign(driveState, patch);
      },
    },
    {
      background: options?.background ?? false,
      force: options?.force ?? false,
    },
  );
}

async function disconnectInternal(notice = ''): Promise<void> {
  resetInMemoryDisconnected(notice);
  clearDriveMeta();
  channel?.post({ type: 'disconnected' });
  if (useNativeDriveAuth()) {
    const { auth } = await loadDriveRuntime();
    await auth.signOutNativeDrive(true).catch(() => {});
  } else {
    await database.deleteSecret('gdrive-token').catch(() => {});
  }
}

export async function disconnectGoogleDrive(): Promise<void> {
  await disconnectInternal();
}

export async function deleteGoogleDriveBackup(): Promise<boolean> {
  const meta = readDriveMeta();
  if (!driveState.configured || !meta?.linked || driveState.offline) {
    return false;
  }
  clearDebounce();
  const { api, auth, del } = await loadDriveRuntime();
  return del.executeDriveBackupDelete({
    api: api.createDriveApiClient(),
    auth,
    getEpoch: () => sessionEpoch,
    getToken: () => cachedToken,
    setToken: (t) => { cachedToken = t; },
    setActiveAbort: (c) => { activeAbort = c; },
    getChannel: () => channel,
    patchState: (patch) => { Object.assign(driveState, patch); },
    finalizeDeletedDisconnect: (notice) => disconnectInternal(notice),
  });
}

function maybeSyncOnResume(forceWhenDirty: boolean): void {
  if (
    driveState.status === 'connecting' ||
    driveState.status === 'syncing' ||
    driveState.status === 'deleting'
  ) {
    return;
  }
  const current = readDriveMeta();
  if (!driveState.configured || !current?.linked) return;
  if (!isLocalTokenFresh() && !useNativeDriveAuth()) {
    cachedToken = null;
    driveState.status = 'reconnect_needed';
    return;
  }
  if (driveState.offline) return;
  const stale =
    !current.lastSyncedAt ||
    Date.now() - current.lastSyncedAt > VISIBILITY_THROTTLE_MS;
  if (current.localDirty || current.pendingPhotoSync || stale) {
    void syncGoogleDriveNow({
      background: true,
      force: forceWhenDirty && (current.localDirty || current.pendingPhotoSync),
    });
  }
}

export function initDriveSync(): () => void {
  driveState.configured = isDriveConfigured();
  driveState.offline = typeof navigator !== 'undefined' && !navigator.onLine;
  const meta = readDriveMeta();
  const bootEpoch = sessionEpoch;

  if (useNativeDriveAuth()) {
    if (meta?.linked) {
      Object.assign(driveState, {
        linked: true,
        email: meta.email ?? '',
        lastSyncedAt: meta.lastSyncedAt ?? null,
        hasPendingChanges: meta.localDirty,
        status: 'connected' as DriveSyncStatus,
      });
    } else {
      driveState.linked = false;
      driveState.status = 'disconnected';
    }
    void loadDriveRuntime().then(async ({ auth }) => {
      if (sessionEpoch !== bootEpoch) return;
      const status = await auth.getNativeDriveStatus();
      if (sessionEpoch !== bootEpoch) return;
      if (!status || !status.configured) {
        setNativeDriveConfigured(false);
        driveState.configured = false;
        driveState.gisReady = false;
        driveState.linked = false;
        driveState.status = 'disconnected';
        return;
      }
      driveState.configured = true;
      driveState.gisReady = true;
      const latestMeta = readDriveMeta();
      if (latestMeta?.linked) {
        cachedToken = await auth.readCachedToken();
        if (sessionEpoch !== bootEpoch) return;
        if (!isLocalTokenFresh()) {
          cachedToken = null;
          driveState.status = 'reconnect_needed';
        } else if (!driveState.offline) {
          void syncGoogleDriveNow({ background: true });
        }
      }
    });
  } else if (driveState.configured && meta?.linked) {
    Object.assign(driveState, {
      linked: true,
      email: meta.email ?? '',
      lastSyncedAt: meta.lastSyncedAt ?? null,
      hasPendingChanges: meta.localDirty,
      status: 'connected' as DriveSyncStatus,
    });
    void loadDriveRuntime().then(async ({ auth }) => {
      if (sessionEpoch !== bootEpoch) return;
      cachedToken = await auth.readCachedToken();
      if (sessionEpoch !== bootEpoch) return;
      if (!isLocalTokenFresh()) {
        cachedToken = null;
        driveState.status = 'reconnect_needed';
      } else if (!driveState.offline) {
        void syncGoogleDriveNow({ background: true });
      }
    });
  } else {
    driveState.linked = false;
    driveState.status = 'disconnected';
  }

  channel = createDriveBroadcastChannel((msg) => void handleBroadcastMessage(msg));
  const unsubDb = onCookbookMutated(() => {
    if (!driveState.configured || !driveState.linked) return;
    const updated = markDriveMetaDirty();
    if (!updated) return;
    driveState.hasPendingChanges = true;
    channel?.post({ type: 'dirty', mutationSeq: updated.mutationSeq });
    scheduleDebouncedSync();
  });
  const unsubLifecycle = attachDriveLifecycleListeners({
    onOnline: () => {
      driveState.offline = false;
      maybeSyncOnResume(true);
    },
    onOffline: () => {
      driveState.offline = true;
      clearDebounce();
    },
    onVisible: () => maybeSyncOnResume(false),
  });

  return () => {
    clearDebounce();
    activeAbort?.abort();
    activeAbort = null;
    unsubDb();
    unsubLifecycle();
    channel?.close();
    channel = null;
  };
}
