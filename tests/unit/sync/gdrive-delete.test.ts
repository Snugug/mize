// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { DriveApiClient } from '$lib/sync/gdrive-api';
import { deleteAllDriveAppDataFiles } from '$lib/sync/gdrive-delete';
import { DriveApiError, type DriveSyncProgress } from '$lib/sync/gdrive-types';

function makeApi(overrides?: Partial<DriveApiClient>): DriveApiClient {
  return {
    fetchAccountIdentity: vi.fn(),
    listAppDataFiles: vi.fn(async () => []),
    getFileMetadata: vi.fn(),
    downloadFileBytes: vi.fn(),
    downloadFileText: vi.fn(),
    createAppDataFile: vi.fn(),
    updateFileMedia: vi.fn(),
    deleteFile: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('deleteAllDriveAppDataFiles', () => {
  it('succeeds cleanly with 0 deletes when appDataFolder is already empty', async () => {
    const api = makeApi({ listAppDataFiles: vi.fn(async () => []) });
    const progress: DriveSyncProgress[] = [];

    const result = await deleteAllDriveAppDataFiles({
      token: 'tok',
      api,
      onProgress: (p) => progress.push(p),
    });

    expect(result).toEqual({ deletedCount: 0, failedCount: 0 });
    expect(api.deleteFile).not.toHaveBeenCalled();
    expect(progress).toEqual([{ phase: 'deleting' }]);
  });

  it('deletes all catalog and photo files with bounded concurrency and progress', async () => {
    const files = [
      { id: 'f-1', name: 'cookbook.json' },
      { id: 'f-2', name: 'cookbook.json' },
      { id: 'f-3', name: 'img-aaaa' },
      { id: 'f-4', name: 'img-bbbb' },
      { id: 'f-5', name: 'img-cccc' },
    ];
    const deleted: string[] = [];
    const api = makeApi({
      listAppDataFiles: vi.fn(async () => files),
      deleteFile: vi.fn(async (_t, id) => {
        deleted.push(id);
      }),
    });
    const progress: DriveSyncProgress[] = [];

    const result = await deleteAllDriveAppDataFiles({
      token: 'tok',
      api,
      onProgress: (p) => progress.push(p),
    });

    expect(result).toEqual({ deletedCount: 5, failedCount: 0 });
    expect(deleted.sort()).toEqual(['f-1', 'f-2', 'f-3', 'f-4', 'f-5']);
    expect(progress.at(-1)).toEqual({
      phase: 'deleting',
      completed: 5,
      total: 5,
    });
  });

  it('treats 404 not_found as already deleted and counts transient failures separately', async () => {
    const files = [
      { id: 'f-ok', name: 'cookbook.json' },
      { id: 'f-404', name: 'img-gone' },
      { id: 'f-500', name: 'img-fail' },
    ];
    const api = makeApi({
      listAppDataFiles: vi.fn(async () => files),
      deleteFile: vi.fn(async (_t, id) => {
        if (id === 'f-404') {
          throw new DriveApiError('not_found', 'gone', { status: 404 });
        }
        if (id === 'f-500') {
          throw new DriveApiError('transient', 'server error', { status: 500 });
        }
      }),
    });

    const result = await deleteAllDriveAppDataFiles({ token: 'tok', api });
    expect(result).toEqual({ deletedCount: 2, failedCount: 1 });
  });

  it('propagates 401 auth_expired immediately', async () => {
    const api = makeApi({
      listAppDataFiles: vi.fn(async () => [{ id: 'f-1', name: 'cookbook.json' }]),
      deleteFile: vi.fn(async () => {
        throw new DriveApiError('auth_expired', 'expired', { status: 401 });
      }),
    });

    await expect(
      deleteAllDriveAppDataFiles({ token: 'tok', api }),
    ).rejects.toMatchObject({ kind: 'auth_expired' });
  });
});
