// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/db/client', async () => {
  const ops = await import('$lib/db/operations');
  return {
    database: { ...ops, mergeArchiveRemote: ops.mergeArchive },
    onCookbookMutated: () => () => {},
  };
});

import { database } from '$lib/db/client';
import { resetDatabase } from '$lib/db/idb';
import {
  _resetGisForTests,
  clearCachedToken,
  isGisReady,
  isTokenFresh,
  preloadGis,
  readCachedToken,
  requestDriveToken,
  saveCachedToken,
  TOKEN_SKEW_MS,
} from '$lib/sync/gdrive-auth';
import { DRIVE_APPDATA_SCOPE, DriveAuthError } from '$lib/sync/gdrive-types';

describe('gdrive-auth', () => {
  beforeEach(async () => {
    await resetDatabase();
    _resetGisForTests();
    document.head.innerHTML = '';
    delete (globalThis as { google?: unknown }).google;
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    delete (globalThis as { google?: unknown }).google;
  });

  it('preloads GIS script lazily once and resets loader on error so retry works', async () => {
    const appended: HTMLScriptElement[] = [];
    vi.spyOn(document.head, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
      appended.push(node as unknown as HTMLScriptElement);
      return node;
    });

    const firstPromise = preloadGis({ timeoutMs: 2000 });
    expect(appended).toHaveLength(1);
    expect(appended[0].src).toBe('https://accounts.google.com/gsi/client');
    appended[0].dispatchEvent(new Event('error'));
    await expect(firstPromise).rejects.toMatchObject({ kind: 'gis_load_failed' });

    const secondPromise = preloadGis({ timeoutMs: 2000 });
    expect(appended).toHaveLength(2);
    (globalThis as { google?: unknown }).google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn(() => ({ requestAccessToken: vi.fn() })),
          hasGrantedAllScopes: () => true,
        },
      },
    };
    appended[1].dispatchEvent(new Event('load'));
    await expect(secondPromise).resolves.toBeUndefined();
    expect(isGisReady()).toBe(true);
  });

  it('invokes requestAccessToken synchronously with login_hint, handles error_callback, and enforces scope', async () => {
    let savedCallback: ((res: Record<string, unknown>) => void) | undefined;
    let savedErrorCallback: ((err: { type: string }) => void) | undefined;
    const requestAccessToken = vi.fn();

    (globalThis as { google?: unknown }).google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((cfg) => {
            savedCallback = cfg.callback;
            savedErrorCallback = cfg.error_callback;
            return { requestAccessToken };
          }),
          hasGrantedAllScopes: (res: { scope?: string }, scope: string) =>
            (res.scope ?? '').split(/\s+/).includes(scope),
        },
      },
    };

    await preloadGis();

    // Synchronous invocation before any microtask
    const p1 = requestDriveToken({
      prompt: '',
      loginHint: 'chef@example.com',
    });
    expect(requestAccessToken).toHaveBeenCalledTimes(1);
    expect(requestAccessToken).toHaveBeenCalledWith({
      prompt: '',
      login_hint: 'chef@example.com',
    });
    savedCallback?.({
      access_token: 'tok-abc',
      expires_in: 3600,
      scope: DRIVE_APPDATA_SCOPE,
    });
    const tok = await p1;
    expect(tok.accessToken).toBe('tok-abc');
    expect(isTokenFresh(tok)).toBe(true);

    // Popup closed via error_callback never hangs
    const p2 = requestDriveToken({ prompt: 'select_account' });
    savedErrorCallback?.({ type: 'popup_closed' });
    await expect(p2).rejects.toMatchObject({ kind: 'cancelled' });

    // Popup blocked via error_callback
    const p3 = requestDriveToken({ prompt: 'select_account' });
    savedErrorCallback?.({ type: 'popup_failed_to_open' });
    await expect(p3).rejects.toMatchObject({ kind: 'popup_blocked' });

    // OAuth access_denied via callback
    const p4 = requestDriveToken({ prompt: 'select_account' });
    savedCallback?.({ error: 'access_denied' });
    await expect(p4).rejects.toMatchObject({ kind: 'cancelled' });

    // Granular scope unchecked -> scope_denied
    const p5 = requestDriveToken({ prompt: 'select_account' });
    savedCallback?.({ access_token: 'tok-bad', expires_in: 3600, scope: 'email' });
    await expect(p5).rejects.toBeInstanceOf(DriveAuthError);
    await expect(p5).rejects.toMatchObject({ kind: 'scope_denied' });
  });

  it('caches encrypted tokens in IDB secrets, respects TOKEN_SKEW_MS, and handles putSecret failure cleanly', async () => {
    const fresh = {
      accessToken: 'secret-token',
      expiresAt: Date.now() + 3_600_000,
    };
    expect(await saveCachedToken(fresh)).toBe(true);
    expect(await readCachedToken()).toEqual(fresh);

    const expiringSoon = {
      accessToken: 'almost-dead',
      expiresAt: Date.now() + TOKEN_SKEW_MS - 1000,
    };
    expect(isTokenFresh(expiringSoon)).toBe(false);
    await saveCachedToken(expiringSoon);
    expect(await readCachedToken()).toBeNull();

    await saveCachedToken(fresh);
    await clearCachedToken();
    expect(await readCachedToken()).toBeNull();

    // Non-throwing putSecret { ok: false } returns false cleanly
    const spy = vi
      .spyOn(database, 'putSecret')
      .mockResolvedValueOnce({ ok: false, reason: 'crypto_unavailable' });
    expect(await saveCachedToken(fresh)).toBe(false);
    spy.mockRestore();
  });

  it('removes dead script tag on preloadGis timeout so subsequent retry appends fresh script', async () => {
    vi.useFakeTimers();
    const appended: HTMLScriptElement[] = [];
    vi.spyOn(document.head, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
      appended.push(node as unknown as HTMLScriptElement);
      return node;
    });

    const p1 = preloadGis({ timeoutMs: 100 });
    const handled = p1.catch((e) => e);
    await vi.advanceTimersByTimeAsync(150);
    const err = await handled;
    expect(err).toMatchObject({ kind: 'gis_load_failed' });
    expect(document.head.querySelector('script')).toBeNull();

    const p2 = preloadGis({ timeoutMs: 1000 });
    expect(appended).toHaveLength(2);
    (globalThis as { google?: unknown }).google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn(() => ({ requestAccessToken: vi.fn() })),
          hasGrantedAllScopes: () => true,
        },
      },
    };
    appended[1].dispatchEvent(new Event('load'));
    await expect(p2).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});
