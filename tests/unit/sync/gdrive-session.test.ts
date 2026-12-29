// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mutationListeners = new Set<() => void>();
const secrets = new Map<string, string>();
let loadCookbookCalls = 0;

vi.mock('$lib/db/client', () => ({
  database: {
    getSecret: vi.fn(async (k: string) => secrets.get(k)),
    putSecret: vi.fn(async (k: string, v: string) => {
      secrets.set(k, v);
      return { ok: true };
    }),
    deleteSecret: vi.fn(async (k: string) => {
      secrets.delete(k);
    }),
  },
  onCookbookMutated: (cb: () => void) => {
    mutationListeners.add(cb);
    return () => mutationListeners.delete(cb);
  },
}));

vi.mock('$lib/state/cookbook.svelte', () => ({
  loadCookbook: vi.fn(async () => {
    loadCookbookCalls += 1;
  }),
}));

const mockRunSync = vi.fn();
const mockFetchIdentity = vi.fn();
const mockListFiles = vi.fn();
const mockDeleteFile = vi.fn();

vi.mock('$lib/sync/gdrive-sync', () => ({
  runDriveSyncCycle: (...args: unknown[]) => mockRunSync(...args),
}));

vi.mock('$lib/sync/gdrive-api', () => ({
  createDriveApiClient: () => ({
    fetchAccountIdentity: (...args: unknown[]) => mockFetchIdentity(...args),
    listAppDataFiles: (...args: unknown[]) => mockListFiles(...args),
    deleteFile: (...args: unknown[]) => mockDeleteFile(...args),
  }),
}));

const mockRequestToken = vi.fn();
let mockGisReady = true;

vi.mock('$lib/sync/gdrive-auth', async () => {
  const actual = await vi.importActual<typeof import('$lib/sync/gdrive-auth')>(
    '$lib/sync/gdrive-auth',
  );
  return {
    ...actual,
    preloadGis: vi.fn(async () => {}),
    isGisReady: () => mockGisReady,
    requestDriveToken: (...args: unknown[]) => mockRequestToken(...args),
  };
});

import { readDriveMeta, writeDriveMeta } from '$lib/sync/gdrive-meta';
import {
  connectGoogleDrive,
  deleteGoogleDriveBackup,
  disconnectGoogleDrive,
  driveState,
  initDriveSync,
  prepareGoogleSignIn,
  reconnectGoogleDrive,
  syncGoogleDriveNow,
} from '$lib/sync/gdrive-session.svelte';
import { DriveApiError } from '$lib/sync/gdrive-types';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  private listeners = new Set<(ev: MessageEvent) => void>();
  constructor(public name: string) {
    FakeBroadcastChannel.instances.push(this);
  }
  addEventListener(_: string, cb: (ev: MessageEvent) => void) {
    this.listeners.add(cb);
  }
  removeEventListener(_: string, cb: (ev: MessageEvent) => void) {
    this.listeners.delete(cb);
  }
  postMessage(data: unknown) {
    for (const peer of FakeBroadcastChannel.instances) {
      if (peer === this || peer.name !== this.name) continue;
      for (const cb of peer.listeners) cb({ data } as MessageEvent);
    }
  }
  close() {
    this.listeners.clear();
    FakeBroadcastChannel.instances = FakeBroadcastChannel.instances.filter(
      (i) => i !== this,
    );
  }
}

describe('gdrive-session store & auto-sync scheduler', () => {
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client-id.apps.googleusercontent.com');
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      configurable: true,
    });
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    FakeBroadcastChannel.instances = [];
    secrets.clear();
    mutationListeners.clear();
    loadCookbookCalls = 0;
    mockGisReady = true;
    mockRunSync.mockReset();
    mockFetchIdentity.mockReset();
    mockListFiles.mockReset();
    mockDeleteFile.mockReset();
    mockRequestToken.mockReset();
  });

  afterEach(async () => {
    cleanup?.();
    await disconnectGoogleDrive();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('connects, debounces local edits (1s), and keeps mid-sync edits dirty for follow-up', async () => {
    cleanup = initDriveSync();
    await prepareGoogleSignIn();

    mockRequestToken.mockResolvedValueOnce({
      accessToken: 'tok-1',
      expiresAt: Date.now() + 3_600_000,
    });
    mockFetchIdentity.mockResolvedValueOnce({
      email: 'chef@example.com',
      permissionId: 'p-1',
    });
    mockRunSync.mockResolvedValueOnce({
      cookbookFileId: 'f-1',
      lastSyncedRevisionId: 'rev-1',
      pendingPhotoSync: false,
      incompleteUpload: false,
      summary: { recipesMerged: 0, mealsMerged: 0, imagesMerged: 0 },
      pushed: true,
    });

    await connectGoogleDrive();
    expect(driveState.linked).toBe(true);
    expect(driveState.email).toBe('chef@example.com');
    expect(driveState.status).toBe('connected');
    expect(mockRunSync).toHaveBeenCalledTimes(1);

    // Local mutation marks durable localDirty and debounces 1s
    mockRunSync.mockResolvedValueOnce({
      cookbookFileId: 'f-1',
      lastSyncedRevisionId: 'rev-2',
      pendingPhotoSync: false,
      incompleteUpload: false,
      summary: { recipesMerged: 0, mealsMerged: 0, imagesMerged: 0 },
      pushed: true,
    });
    for (const cb of mutationListeners) cb();
    expect(readDriveMeta()?.localDirty).toBe(true);
    expect(driveState.hasPendingChanges).toBe(true);

    await vi.advanceTimersByTimeAsync(900);
    expect(mockRunSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(mockRunSync).toHaveBeenCalledTimes(2);
    expect(readDriveMeta()?.localDirty).toBe(false);
  });

  it('rejects account switch on Reconnect and fails closed if about.get fails', async () => {
    writeDriveMeta({
      linked: true,
      email: 'alice@example.com',
      permissionId: 'perm-alice',
      localDirty: true,
      mutationSeq: 1,
      pendingPhotoSync: false,
    });
    cleanup = initDriveSync();
    await prepareGoogleSignIn();

    // Wrong account selected
    mockRequestToken.mockResolvedValueOnce({
      accessToken: 'tok-bob',
      expiresAt: Date.now() + 3_600_000,
    });
    mockFetchIdentity.mockResolvedValueOnce({
      email: 'bob@example.com',
      permissionId: 'perm-bob',
    });
    await reconnectGoogleDrive();
    expect(driveState.status).toBe('reconnect_needed');
    expect(driveState.error).toContain('bob@example.com');
    expect(driveState.error).toContain('alice@example.com');
    expect(mockRunSync).not.toHaveBeenCalled();

    // Fails closed when identity lookup throws on Reconnect
    mockRequestToken.mockResolvedValueOnce({
      accessToken: 'tok-alice',
      expiresAt: Date.now() + 3_600_000,
    });
    mockFetchIdentity.mockRejectedValueOnce(new Error('network down'));
    await reconnectGoogleDrive();
    expect(driveState.status).toBe('reconnect_needed');
    expect(driveState.error).toContain('Could not verify');
    expect(mockRunSync).not.toHaveBeenCalled();
  });

  it('transitions to reconnect_needed on 401 and pauses auto-sync on quota_exceeded', async () => {
    secrets.set(
      'gdrive-token',
      JSON.stringify({ accessToken: 'tok-1', expiresAt: Date.now() + 3_600_000 }),
    );
    writeDriveMeta({
      linked: true,
      email: 'alice@example.com',
      localDirty: true,
      mutationSeq: 2,
      pendingPhotoSync: false,
    });
    mockRunSync.mockRejectedValueOnce(
      new DriveApiError('quota_exceeded', 'full', { status: 403 }),
    );
    cleanup = initDriveSync();
    await vi.runAllTimersAsync();

    expect(driveState.status).toBe('error');
    expect(driveState.error).toBe('Google Drive storage is full.');

    // Auto-sync paused after quota_exceeded
    for (const cb of mutationListeners) cb();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mockRunSync).toHaveBeenCalledTimes(1);

    // Manual sync resumes; 401 transitions to reconnect_needed
    mockRunSync.mockRejectedValueOnce(
      new DriveApiError('auth_expired', 'expired', { status: 401 }),
    );
    await syncGoogleDriveNow({ background: false });
    expect(driveState.status).toBe('reconnect_needed');
    expect(secrets.has('gdrive-token')).toBe(false);
    expect(readDriveMeta()?.localDirty).toBe(true);
  });

  it('prevents Disconnect-vs-in-flight-sync race from resurrecting a disconnected link', async () => {
    secrets.set(
      'gdrive-token',
      JSON.stringify({ accessToken: 'tok-1', expiresAt: Date.now() + 3_600_000 }),
    );
    writeDriveMeta({
      linked: true,
      email: 'alice@example.com',
      localDirty: true,
      mutationSeq: 1,
      pendingPhotoSync: false,
    });

    let resolveSync!: (v: unknown) => void;
    let capturedSignal: AbortSignal | undefined;
    mockRunSync.mockImplementationOnce(
      (input: { signal?: AbortSignal }) =>
        new Promise((resolve) => {
          capturedSignal = input.signal;
          resolveSync = resolve;
        }),
    );

    cleanup = initDriveSync();
    await vi.advanceTimersByTimeAsync(10);
    expect(driveState.status).toBe('syncing');

    await disconnectGoogleDrive();
    expect(capturedSignal?.aborted).toBe(true);
    expect(driveState.linked).toBe(false);
    expect(readDriveMeta()).toBeNull();

    // Even if the in-flight promise resolves afterward, link must NOT resurrect
    resolveSync({
      cookbookFileId: 'f-1',
      lastSyncedRevisionId: 'rev-1',
      pendingPhotoSync: false,
      incompleteUpload: false,
      summary: { recipesMerged: 1, mealsMerged: 0, imagesMerged: 0 },
      pushed: true,
    });
    await vi.advanceTimersByTimeAsync(10);
    expect(driveState.linked).toBe(false);
    expect(readDriveMeta()).toBeNull();
  });

  it('syncs multi-tab BroadcastChannel events (synced, dirty, disconnected)', async () => {
    writeDriveMeta({
      linked: true,
      email: 'alice@example.com',
      localDirty: false,
      mutationSeq: 1,
      pendingPhotoSync: false,
    });
    cleanup = initDriveSync();
    await vi.advanceTimersByTimeAsync(10);

    const peer = new FakeBroadcastChannel('mize-gdrive-sync');
    peer.postMessage({ type: 'dirty', mutationSeq: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(driveState.hasPendingChanges).toBe(true);

    peer.postMessage({ type: 'synced', merged: true, lastSyncedAt: 9999 });
    await vi.advanceTimersByTimeAsync(10);
    expect(driveState.lastSyncedAt).toBe(9999);
    expect(loadCookbookCalls).toBe(1);

    peer.postMessage({ type: 'disconnected' });
    await vi.advanceTimersByTimeAsync(0);
    expect(driveState.linked).toBe(false);
    expect(driveState.status).toBe('disconnected');
    peer.close();
  });

  it('keeps mid-sync edits dirty, schedules follow-up sync, and handles visibility/online/token_updated', async () => {
    secrets.set(
      'gdrive-token',
      JSON.stringify({ accessToken: 'tok-1', expiresAt: Date.now() + 3_600_000 }),
    );
    writeDriveMeta({
      linked: true,
      email: 'alice@example.com',
      localDirty: true,
      mutationSeq: 1,
      pendingPhotoSync: false,
    });

    let resolveFirst!: (v: unknown) => void;
    mockRunSync
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue({
        cookbookFileId: 'f-1',
        lastSyncedRevisionId: 'rev-2',
        pendingPhotoSync: false,
        incompleteUpload: false,
        summary: { recipesMerged: 0, mealsMerged: 0, imagesMerged: 0 },
        pushed: true,
      });

    cleanup = initDriveSync();
    await vi.advanceTimersByTimeAsync(10);
    expect(driveState.status).toBe('syncing');

    // Mutate mid-sync -> bumps mutationSeq while first sync is in flight
    for (const cb of mutationListeners) cb();

    resolveFirst({
      cookbookFileId: 'f-1',
      lastSyncedRevisionId: 'rev-1',
      pendingPhotoSync: false,
      incompleteUpload: false,
      summary: { recipesMerged: 0, mealsMerged: 0, imagesMerged: 0 },
      pushed: true,
    });
    await vi.advanceTimersByTimeAsync(10);
    // Still dirty because mutation occurred mid-sync
    expect(readDriveMeta()?.localDirty).toBe(true);

    // 1s follow-up debounce runs second sync and clears dirty
    await vi.advanceTimersByTimeAsync(1100);
    expect(mockRunSync).toHaveBeenCalledTimes(2);
    expect(readDriveMeta()?.localDirty).toBe(false);

    // Offline -> online resumes dirty sync
    window.dispatchEvent(new Event('offline'));
    expect(driveState.offline).toBe(true);
    for (const cb of mutationListeners) cb();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(mockRunSync).toHaveBeenCalledTimes(3);

    // Token expires while backgrounded -> visibilitychange transitions to reconnect_needed without popup
    await vi.advanceTimersByTimeAsync(3_700_000);
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(driveState.status).toBe('reconnect_needed');

    // Peer tab updates token -> BroadcastChannel token_updated restores connected status
    secrets.set(
      'gdrive-token',
      JSON.stringify({ accessToken: 'tok-fresh', expiresAt: Date.now() + 3_600_000 }),
    );
    const peer = new FakeBroadcastChannel('mize-gdrive-sync');
    peer.postMessage({ type: 'token_updated' });
    await vi.advanceTimersByTimeAsync(10);
    expect(driveState.status).toBe('connected');
    peer.close();
  });

  it('deletes all Drive appData files, disconnects, broadcasts disconnected, and sets notice', async () => {
    secrets.set(
      'gdrive-token',
      JSON.stringify({ accessToken: 'tok-del', expiresAt: Date.now() + 3_600_000 }),
    );
    writeDriveMeta({
      linked: true,
      email: 'alice@example.com',
      permissionId: 'perm-alice',
      localDirty: false,
      mutationSeq: 1,
      pendingPhotoSync: false,
    });
    mockRunSync.mockResolvedValueOnce({
      cookbookFileId: 'f-1',
      lastSyncedRevisionId: 'rev-1',
      pendingPhotoSync: false,
      incompleteUpload: false,
      summary: { recipesMerged: 0, mealsMerged: 0, imagesMerged: 0 },
      pushed: false,
    });
    mockListFiles.mockResolvedValueOnce([
      { id: 'f-1', name: 'cookbook.json' },
      { id: 'f-2', name: 'img-deadbeef' },
    ]);
    mockDeleteFile.mockResolvedValue(undefined);

    const peer = new FakeBroadcastChannel('mize-gdrive-sync');
    const peerMessages: unknown[] = [];
    peer.addEventListener('message', (e) => peerMessages.push(e.data));

    cleanup = initDriveSync();
    await vi.runAllTimersAsync();
    expect(driveState.status).toBe('connected');

    const ok = await deleteGoogleDriveBackup();
    expect(ok).toBe(true);
    expect(mockDeleteFile).toHaveBeenCalledTimes(2);
    expect(driveState.linked).toBe(false);
    expect(driveState.status).toBe('disconnected');
    expect(driveState.notice).toBe('Drive backup deleted.');
    expect(readDriveMeta()).toBeNull();
    expect(secrets.has('gdrive-token')).toBe(false);
    expect(peerMessages).toContainEqual({ type: 'disconnected' });
    peer.close();
  });

  it('re-authenticates with account check when deleting with an expired session and rejects wrong account', async () => {
    writeDriveMeta({
      linked: true,
      email: 'alice@example.com',
      permissionId: 'perm-alice',
      localDirty: false,
      mutationSeq: 1,
      pendingPhotoSync: false,
    });
    cleanup = initDriveSync();
    await prepareGoogleSignIn();
    await vi.runAllTimersAsync();
    expect(driveState.status).toBe('reconnect_needed');

    // Wrong account must NEVER delete files
    mockRequestToken.mockResolvedValueOnce({
      accessToken: 'tok-bob',
      expiresAt: Date.now() + 3_600_000,
    });
    mockFetchIdentity.mockResolvedValueOnce({
      email: 'bob@example.com',
      permissionId: 'perm-bob',
    });
    const wrongOk = await deleteGoogleDriveBackup();
    expect(wrongOk).toBe(false);
    expect(mockListFiles).not.toHaveBeenCalled();
    expect(driveState.linked).toBe(true);
    expect(driveState.status).toBe('reconnect_needed');
    expect(driveState.error).toContain('bob@example.com');

    // Correct account deletes and disconnects
    mockRequestToken.mockResolvedValueOnce({
      accessToken: 'tok-alice',
      expiresAt: Date.now() + 3_600_000,
    });
    mockFetchIdentity.mockResolvedValueOnce({
      email: 'alice@example.com',
      permissionId: 'perm-alice',
    });
    mockListFiles.mockResolvedValueOnce([{ id: 'f-1', name: 'cookbook.json' }]);
    mockDeleteFile.mockResolvedValueOnce(undefined);

    const rightOk = await deleteGoogleDriveBackup();
    expect(rightOk).toBe(true);
    expect(mockDeleteFile).toHaveBeenCalledWith(
      'tok-alice',
      'f-1',
      expect.any(AbortSignal),
    );
    expect(driveState.linked).toBe(false);
    expect(driveState.notice).toBe('Drive backup deleted.');
  });

  it('keeps account linked with error if partial deletion fails so user can retry', async () => {
    secrets.set(
      'gdrive-token',
      JSON.stringify({ accessToken: 'tok-del', expiresAt: Date.now() + 3_600_000 }),
    );
    writeDriveMeta({
      linked: true,
      email: 'alice@example.com',
      localDirty: false,
      mutationSeq: 1,
      pendingPhotoSync: false,
    });
    mockRunSync.mockResolvedValueOnce({
      cookbookFileId: 'f-1',
      lastSyncedRevisionId: 'rev-1',
      pendingPhotoSync: false,
      incompleteUpload: false,
      summary: { recipesMerged: 0, mealsMerged: 0, imagesMerged: 0 },
      pushed: false,
    });
    mockListFiles.mockResolvedValueOnce([
      { id: 'f-1', name: 'cookbook.json' },
      { id: 'f-2', name: 'img-fail' },
    ]);
    mockDeleteFile.mockImplementation(async (_t, id) => {
      if (id === 'f-2') {
        throw new DriveApiError('transient', 'boom', { status: 500 });
      }
    });

    cleanup = initDriveSync();
    await vi.runAllTimersAsync();

    const ok = await deleteGoogleDriveBackup();
    expect(ok).toBe(false);
    expect(driveState.linked).toBe(true);
    expect(driveState.status).toBe('error');
    expect(driveState.error).toContain('Could not delete all Drive backup files');
  });
});
