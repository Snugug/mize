/**
 * Async sync execution and epoch-guarded metadata finalization for Google Drive
 * (dynamically imported by gdrive-session.svelte.ts).
 */
import { database } from '$lib/db/client';
import { loadCookbook } from '$lib/state/cookbook.svelte';
import type { MergeSummary } from '$lib/types';
import { createDriveApiClient } from './gdrive-api';
import { clearCachedToken, readCachedToken, type CachedDriveToken } from './gdrive-auth';
import { formatDriveError, isAbortError, withDriveSyncLock } from './gdrive-lock';
import {
  readDriveMeta,
  writeDriveMeta,
  type DriveChannelHandle,
} from './gdrive-meta';
import { runDriveSyncCycle } from './gdrive-sync';
import type {
  DriveBroadcastMessage,
  DriveSyncProgress,
  DriveSyncStatus,
} from './gdrive-types';

export interface DriveSessionHooks {
  getEpoch: () => number;
  getToken: () => CachedDriveToken | null;
  setToken: (token: CachedDriveToken | null) => void;
  setActiveAbort: (controller: AbortController | null) => void;
  getChannel: () => DriveChannelHandle | null;
  isQuotaPaused: () => boolean;
  setQuotaPaused: (paused: boolean) => void;
  scheduleFollowUp: () => void;
  patchState: (patch: {
    status?: DriveSyncStatus;
    error?: string;
    notice?: string;
    progress?: DriveSyncProgress | null;
    lastSyncedAt?: number | null;
    hasPendingChanges?: boolean;
    lastSummary?: MergeSummary | null;
    lastSyncWasManual?: boolean;
  }) => void;
}

function isFresh(token: CachedDriveToken | null, now = Date.now()): boolean {
  return Boolean(token && token.accessToken && token.expiresAt - now > 120_000);
}

function hasMerged(s: MergeSummary): boolean {
  return (
    s.recipesMerged > 0 ||
    s.mealsMerged > 0 ||
    s.imagesMerged > 0 ||
    Boolean(s.groceryMerged) ||
    (s.sessionsMerged ?? 0) > 0
  );
}

export async function executeDriveSync(
  hooks: DriveSessionHooks,
  options: { background: boolean; force: boolean },
): Promise<void> {
  const { background, force } = options;
  if (background && hooks.isQuotaPaused()) return;

  const startEpoch = hooks.getEpoch();
  let token = hooks.getToken();
  if (!isFresh(token)) {
    token = await readCachedToken();
    if (hooks.getEpoch() !== startEpoch) return;
    hooks.setToken(token);
  }
  if (!isFresh(token) || !token) {
    hooks.setToken(null);
    await clearCachedToken();
    if (hooks.getEpoch() !== startEpoch) return;
    hooks.patchState({ status: 'reconnect_needed', progress: null });
    return;
  }

  await withDriveSyncLock(background, async () => {
    const freshMeta = readDriveMeta();
    const activeToken = hooks.getToken();
    if (!freshMeta?.linked || hooks.getEpoch() !== startEpoch || !activeToken) {
      return;
    }

    const startMutationSeq = freshMeta.mutationSeq;
    const controller = new AbortController();
    hooks.setActiveAbort(controller);

    hooks.patchState({
      ...(background ? {} : { error: '', notice: '' }),
      status: 'syncing',
      lastSyncWasManual: !background,
      progress: { phase: 'checking' },
    });
    if (!background) hooks.setQuotaPaused(false);

    try {
      const result = await runDriveSyncCycle({
        token: activeToken.accessToken,
        api: createDriveApiClient(),
        db: database,
        meta: freshMeta,
        force,
        signal: controller.signal,
        onProgress: (p) => {
          if (hooks.getEpoch() === startEpoch) {
            hooks.patchState({ progress: p });
          }
        },
      });

      const latestMeta = readDriveMeta();
      if (
        controller.signal.aborted ||
        hooks.getEpoch() !== startEpoch ||
        !latestMeta?.linked
      ) {
        return;
      }

      const stillDirty =
        latestMeta.mutationSeq !== startMutationSeq || result.incompleteUpload;
      const syncedAt = Date.now();
      writeDriveMeta({
        ...latestMeta,
        cookbookFileId: result.cookbookFileId ?? latestMeta.cookbookFileId,
        lastSyncedRevisionId: result.lastSyncedRevisionId,
        lastSyncedAt: syncedAt,
        localDirty: stillDirty,
        pendingPhotoSync: result.pendingPhotoSync,
      });

      const mergedAny = hasMerged(result.summary);
      hooks.patchState({
        lastSyncedAt: syncedAt,
        hasPendingChanges: stillDirty,
        lastSummary: mergedAny ? result.summary : null,
        status: 'connected',
        error: '',
        progress: null,
      });

      if (mergedAny) await loadCookbook();
      hooks.getChannel()?.post({
        type: 'synced',
        merged: mergedAny,
        lastSyncedAt: syncedAt,
      });

      if (stillDirty) hooks.scheduleFollowUp();
    } catch (err) {
      if (isAbortError(err) || hooks.getEpoch() !== startEpoch) return;
      const formatted = formatDriveError(err);
      hooks.patchState({ progress: null });
      if (formatted.kind === 'auth_expired') {
        hooks.setToken(null);
        await clearCachedToken();
        if (hooks.getEpoch() !== startEpoch) return;
        hooks.patchState({ status: 'reconnect_needed', error: '' });
      } else {
        if (formatted.kind === 'quota_exceeded') hooks.setQuotaPaused(true);
        hooks.patchState({ status: 'error', error: formatted.message });
      }
    } finally {
      hooks.setActiveAbort(null);
    }
  });
}

export async function applyDriveBroadcast(
  msg: DriveBroadcastMessage,
  hooks: {
    isLinked: () => boolean;
    getStatus: () => DriveSyncStatus;
    resetDisconnected: () => void;
    setToken: (token: CachedDriveToken) => void;
    setQuotaPaused: (paused: boolean) => void;
    patchState: (patch: {
      linked?: boolean;
      email?: string;
      status?: DriveSyncStatus;
      error?: string;
      lastSyncedAt?: number | null;
      hasPendingChanges?: boolean;
    }) => void;
  },
): Promise<void> {
  if (msg.type === 'disconnected') {
    hooks.resetDisconnected();
    return;
  }
  if (msg.type === 'dirty') {
    if (hooks.isLinked()) hooks.patchState({ hasPendingChanges: true });
    return;
  }
  if (msg.type === 'synced') {
    const meta = readDriveMeta();
    if (!meta?.linked) return;
    hooks.patchState({
      lastSyncedAt: msg.lastSyncedAt,
      hasPendingChanges: meta.localDirty,
      ...(hooks.getStatus() !== 'reconnect_needed' ? { status: 'connected' } : {}),
    });
    if (msg.merged) await loadCookbook();
    return;
  }
  if (msg.type === 'token_updated') {
    const meta = readDriveMeta();
    if (!meta?.linked) return;
    const token = await readCachedToken();
    if (token) {
      hooks.setToken(token);
      hooks.setQuotaPaused(false);
      hooks.patchState({
        linked: true,
        email: meta.email ?? '',
        lastSyncedAt: meta.lastSyncedAt ?? null,
        hasPendingChanges: meta.localDirty,
        ...(hooks.getStatus() !== 'syncing' && hooks.getStatus() !== 'deleting'
          ? { status: 'connected' }
          : {}),
        error: '',
      });
    }
  }
}
