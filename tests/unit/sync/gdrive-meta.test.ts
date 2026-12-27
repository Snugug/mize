// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDriveMeta,
  createDriveBroadcastChannel,
  getGoogleClientId,
  isDriveConfigured,
  markDriveMetaDirty,
  readDriveMeta,
  writeDriveMeta,
} from '$lib/sync/gdrive-meta';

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

describe('gdrive-meta', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads Google Client ID configuration from VITE_GOOGLE_CLIENT_ID', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    expect(getGoogleClientId()).toBe('');
    expect(isDriveConfigured()).toBe(false);

    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '  abc-123.apps.googleusercontent.com  ');
    expect(getGoogleClientId()).toBe('abc-123.apps.googleusercontent.com');
    expect(isDriveConfigured()).toBe(true);
  });

  it('returns null when unlinked or malformed JSON', () => {
    expect(readDriveMeta()).toBeNull();
    storage.setItem('mize.gdrive.meta.v1', '{bad');
    expect(readDriveMeta()).toBeNull();
    storage.setItem('mize.gdrive.meta.v1', JSON.stringify({ linked: false }));
    expect(readDriveMeta()).toBeNull();
  });

  it('persists durable localDirty and increments mutationSeq across reads', () => {
    writeDriveMeta({
      linked: true,
      email: 'chef@example.com',
      permissionId: 'perm-1',
      cookbookFileId: 'file-1',
      lastSyncedRevisionId: 'rev-1',
      lastSyncedAt: 1000,
      localDirty: false,
      mutationSeq: 3,
      pendingPhotoSync: false,
    });

    const next = markDriveMetaDirty();
    expect(next?.localDirty).toBe(true);
    expect(next?.mutationSeq).toBe(4);
    expect(readDriveMeta()).toMatchObject({
      linked: true,
      email: 'chef@example.com',
      permissionId: 'perm-1',
      localDirty: true,
      mutationSeq: 4,
    });

    clearDriveMeta();
    expect(readDriveMeta()).toBeNull();
    expect(markDriveMetaDirty()).toBeNull();
  });

  it('handles BroadcastChannel messaging and degrades cleanly when unavailable', () => {
    const received: unknown[] = [];
    const listeners: Array<(ev: MessageEvent) => void> = [];
    vi.stubGlobal(
      'BroadcastChannel',
      class FakeBC {
        addEventListener(_: string, cb: (ev: MessageEvent) => void) {
          listeners.push(cb);
        }
        removeEventListener(_: string, cb: (ev: MessageEvent) => void) {
          const i = listeners.indexOf(cb);
          if (i >= 0) listeners.splice(i, 1);
        }
        postMessage(data: unknown) {
          for (const cb of [...listeners]) {
            cb({ data } as MessageEvent);
          }
        }
        close() {
          listeners.length = 0;
        }
      },
    );

    const handle = createDriveBroadcastChannel((msg) => received.push(msg));
    handle.post({ type: 'dirty', mutationSeq: 5 });
    expect(received).toEqual([{ type: 'dirty', mutationSeq: 5 }]);
    handle.close();

    vi.stubGlobal('BroadcastChannel', undefined);
    const noop = createDriveBroadcastChannel(() => {});
    expect(() => noop.post({ type: 'disconnected' })).not.toThrow();
    expect(() => noop.close()).not.toThrow();
  });
});
