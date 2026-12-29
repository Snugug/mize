/**
 * Deletes all Mize files in Google Drive's hidden `appDataFolder` with bounded
 * concurrency, optional account-verified re-authentication on expired tokens,
 * and epoch-guarded cleanup (dynamically imported by gdrive-session.svelte.ts).
 */
import type { DriveApiClient } from './gdrive-api';
import type { CachedDriveToken } from './gdrive-auth';
import { verifyAndPersistDriveAuth } from './gdrive-connect';
import { formatDriveError, isAbortError, withDriveSyncLock } from './gdrive-lock';
import {
  readDriveMeta,
  writeDriveMeta,
  type DriveChannelHandle,
} from './gdrive-meta';
import {
  DriveApiError,
  type DriveSyncProgress,
  type DriveSyncStatus,
} from './gdrive-types';

const DELETE_CONCURRENCY = 4;

export interface DeleteDriveFilesResult {
  deletedCount: number;
  failedCount: number;
}

export async function deleteAllDriveAppDataFiles(input: {
  token: string;
  api: DriveApiClient;
  signal?: AbortSignal;
  onProgress?: (progress: DriveSyncProgress) => void;
}): Promise<DeleteDriveFilesResult> {
  if (input.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  input.onProgress?.({ phase: 'deleting' });
  const files = await input.api.listAppDataFiles(input.token, input.signal);
  if (files.length === 0) {
    return { deletedCount: 0, failedCount: 0 };
  }

  let deletedCount = 0;
  let failedCount = 0;
  let completed = 0;
  let cursor = 0;
  input.onProgress?.({ phase: 'deleting', completed: 0, total: files.length });

  const workerCount = Math.min(DELETE_CONCURRENCY, files.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < files.length) {
        if (input.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const file = files[cursor];
        cursor += 1;
        try {
          await input.api.deleteFile(input.token, file.id, input.signal);
          deletedCount += 1;
        } catch (err) {
          if (isAbortError(err)) throw err;
          if (err instanceof DriveApiError && err.kind === 'not_found') {
            deletedCount += 1;
          } else if (
            err instanceof DriveApiError &&
            err.kind === 'auth_expired'
          ) {
            throw err;
          } else {
            failedCount += 1;
          }
        } finally {
          completed += 1;
          input.onProgress?.({
            phase: 'deleting',
            completed,
            total: files.length,
          });
        }
      }
    }),
  );

  return { deletedCount, failedCount };
}

export interface DriveDeleteHooks {
  api: DriveApiClient;
  auth: typeof import('./gdrive-auth');
  getEpoch: () => number;
  getToken: () => CachedDriveToken | null;
  setToken: (token: CachedDriveToken | null) => void;
  setActiveAbort: (controller: AbortController | null) => void;
  getChannel: () => DriveChannelHandle | null;
  patchState: (patch: {
    status?: DriveSyncStatus;
    error?: string;
    notice?: string;
    progress?: DriveSyncProgress | null;
  }) => void;
  finalizeDeletedDisconnect: (notice: string) => Promise<void>;
}

export async function executeDriveBackupDelete(
  hooks: DriveDeleteHooks,
): Promise<boolean> {
  const initialMeta = readDriveMeta();
  if (!initialMeta?.linked) return false;

  const { api, auth } = hooks;
  const startEpoch = hooks.getEpoch();
  let token = hooks.getToken();
  if (!auth.isTokenFresh(token)) {
    token = await auth.readCachedToken();
    if (hooks.getEpoch() !== startEpoch) return false;
    hooks.setToken(token);
  }

  // Re-authenticate with account verification if token expired before entering delete lock
  if (!auth.isTokenFresh(token) || !token) {
    if (!auth.isGisReady()) {
      hooks.patchState({
        status: 'reconnect_needed',
        error: 'Could not load Google sign-in.',
        progress: null,
      });
      return false;
    }
    hooks.patchState({
      error: '',
      notice: '',
      status: 'connecting',
      progress: null,
    });
    try {
      const freshToken = await auth.requestDriveToken({
        prompt: '',
        loginHint: initialMeta.email,
      });
      if (hooks.getEpoch() !== startEpoch) return false;
      const verified = await verifyAndPersistDriveAuth({
        token: freshToken,
        mode: 'reconnect',
        priorMeta: initialMeta,
        api,
        saveToken: auth.saveCachedToken,
      });
      if (hooks.getEpoch() !== startEpoch) return false;
      token = verified.token;
      hooks.setToken(token);
      writeDriveMeta(verified.meta);
      if (verified.persisted) hooks.getChannel()?.post({ type: 'token_updated' });
    } catch (err) {
      if (hooks.getEpoch() !== startEpoch) return false;
      const formatted = formatDriveError(err);
      if (formatted.kind === 'cancelled') {
        hooks.patchState({
          status: 'reconnect_needed',
          notice: formatted.message,
          error: '',
        });
      } else {
        hooks.patchState({
          status: 'reconnect_needed',
          error: formatted.message,
          notice: '',
        });
      }
      return false;
    }
  }

  let deleted = false;
  await withDriveSyncLock(false, async () => {
    const freshMeta = readDriveMeta();
    const activeToken = hooks.getToken();
    if (!freshMeta?.linked || hooks.getEpoch() !== startEpoch || !activeToken) {
      return;
    }

    const controller = new AbortController();
    hooks.setActiveAbort(controller);
    hooks.patchState({
      error: '',
      notice: '',
      status: 'deleting',
      progress: { phase: 'deleting' },
    });

    try {
      const result = await deleteAllDriveAppDataFiles({
        token: activeToken.accessToken,
        api,
        signal: controller.signal,
        onProgress: (p) => {
          if (hooks.getEpoch() === startEpoch) {
            hooks.patchState({ progress: p });
          }
        },
      });

      if (controller.signal.aborted || hooks.getEpoch() !== startEpoch) {
        return;
      }

      if (result.failedCount > 0) {
        hooks.patchState({
          status: 'error',
          progress: null,
          error: 'Could not delete all Drive backup files. Try again.',
        });
        return;
      }

      await hooks.finalizeDeletedDisconnect('Drive backup deleted.');
      deleted = true;
    } catch (err) {
      if (isAbortError(err) || hooks.getEpoch() !== startEpoch) return;
      const formatted = formatDriveError(err);
      hooks.patchState({ progress: null });
      if (formatted.kind === 'auth_expired') {
        hooks.setToken(null);
        await auth.clearCachedToken();
        if (hooks.getEpoch() !== startEpoch) return;
        hooks.patchState({ status: 'reconnect_needed', error: '' });
      } else {
        const message =
          formatted.message === 'Sync failed. Try again.'
            ? 'Could not delete Drive backup. Try again.'
            : formatted.message;
        hooks.patchState({ status: 'error', error: message });
      }
    } finally {
      hooks.setActiveAbort(null);
    }
  });

  return deleted;
}
