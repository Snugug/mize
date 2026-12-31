// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/platform/features', async (importOriginal) => {
  const orig = await importOriginal<typeof import('$lib/platform/features')>();
  return {
    ...orig,
    FEATURE_BYOK_GEMINI: false,
    FEATURE_NATIVE_DB: true,
    FEATURE_NATIVE_DRIVE_AUTH: true,
    FEATURE_NATIVE_WAKE_LOCK: true,
    FEATURE_NATIVE_FILE_SHARE: true,
    FEATURE_SERVICE_WORKER: false,
    IS_NATIVE: true,
    IS_WEB: false,
    FEATURES: {
      ...orig.FEATURES,
      byokGemini: false,
      nativeDb: true,
      nativeDriveAuth: true,
      nativeWakeLock: true,
      nativeFileShare: true,
      serviceWorker: false,
    },
    isFeatureEnabled: (flag: string) =>
      flag !== 'byokGemini' && flag !== 'serviceWorker',
  };
});

import {
  initNativeAppLifecycle,
  parseNativeDeepLink,
} from '$lib/platform/native-app';
import {
  _resetNativeRpcForTests,
  deserializeNativeError,
  installNativeBridge,
} from '$lib/platform/native-rpc';
import { shareOrDownloadFile } from '$lib/pwa/share-file';
import {
  ensurePersistentStorage,
  storageState,
} from '$lib/pwa/storage.svelte';
import { setWakeLock, wakeLock } from '$lib/pwa/wakelock.svelte';
import { initRouter, navigate, router } from '$lib/state/router.svelte';
import { parseLocation } from '$lib/state/routes';
import {
  _resetGisForTests,
  isGisReady,
  preloadGis,
  readCachedToken,
  requestDriveToken,
  signOutNativeDrive,
} from '$lib/sync/gdrive-auth';
import { formatDriveError } from '$lib/sync/gdrive-lock';

describe('native integrations: Drive OAuth, Wake Lock, File Share, Storage, Deep Links, Back, and WKWebView Router', () => {
  let calls: Array<{ method: string; params: Record<string, unknown> }>;
  let handler: (
    method: string,
    params: Record<string, unknown>,
  ) => { ok: boolean; value: unknown };

  beforeEach(() => {
    _resetNativeRpcForTests();
    _resetGisForTests();
    calls = [];
    handler = () => ({ ok: true, value: null });
    document.head.innerHTML = '';
    document.body.innerHTML = '';

    window.MizeAndroidBridge = {
      postMessage: (json: string) => {
        const req = JSON.parse(json) as {
          id: string;
          method: string;
          params: Record<string, unknown>;
        };
        calls.push({ method: req.method, params: req.params });
        const reply = handler(req.method, req.params);
        window.__mizeNativeCallback?.(req.id, reply.ok, reply.value);
      },
    };
    installNativeBridge();
  });

  afterEach(() => {
    delete window.MizeAndroidBridge;
    _resetNativeRpcForTests();
    _resetGisForTests();
  });

  it('delegates Google Drive OAuth to native auth.* RPCs without injecting GIS script', async () => {
    const expiresAt = Date.now() + 3_600_000;
    handler = (method, params) => {
      if (method === 'auth.driveStatus') {
        return {
          ok: true,
          value: {
            configured: true,
            signedIn: true,
            email: 'chef@mize.place',
            expiresAt,
          },
        };
      }
      if (method === 'auth.driveSignIn') {
        return {
          ok: true,
          value: {
            accessToken: params.interactive ? 'interactive-tok' : 'silent-tok',
            expiresAt,
            email: 'chef@mize.place',
          },
        };
      }
      return { ok: true, value: null };
    };

    await preloadGis();
    expect(document.head.querySelector('script')).toBeNull();
    expect(isGisReady()).toBe(true);

    const interactiveTok = await requestDriveToken({
      prompt: 'select_account',
      loginHint: 'chef@mize.place',
    });
    expect(interactiveTok.accessToken).toBe('interactive-tok');
    expect(interactiveTok.email).toBe('chef@mize.place');

    const silentTok = await readCachedToken();
    expect(silentTok?.accessToken).toBe('silent-tok');

    await signOutNativeDrive(true);
    expect(calls.map((c) => c.method)).toEqual([
      'auth.driveStatus',
      'auth.driveSignIn',
      'auth.driveSignIn',
      'auth.driveSignOut',
    ]);

    // AUTH_REVOKED & AUTH_INTERACTION_REQUIRED map to auth_expired -> reconnect_needed
    const revokedErr = deserializeNativeError({
      code: 'AUTH_REVOKED',
      name: 'DriveAuthError',
      message: 'Token revoked',
    });
    expect(formatDriveError(revokedErr)).toEqual({
      kind: 'auth_expired',
      message: '',
    });
  });

  it('delegates wake lock, file share, and storage info to native RPCs', async () => {
    handler = (method, params) => {
      if (method === 'wakelock.set') {
        return { ok: true, value: { active: Boolean(params.enabled) } };
      }
      if (method === 'files.share') {
        return { ok: true, value: { outcome: 'shared' } };
      }
      if (method === 'db.getStorageInfo') {
        return {
          ok: true,
          value: { usageBytes: 2048, availableBytes: 8192, persisted: true },
        };
      }
      return { ok: true, value: null };
    };

    await setWakeLock(true);
    expect(wakeLock.active).toBe(true);
    await setWakeLock(false);
    expect(wakeLock.active).toBe(false);

    const shareOutcome = await shareOrDownloadFile(
      '{"version":1}',
      'focaccia.mizerecipe',
    );
    expect(shareOutcome).toBe('shared');

    const persisted = await ensurePersistentStorage();
    expect(persisted).toBe(true);
    expect(storageState.usageBytes).toBe(2048);
    expect(storageState.quotaBytes).toBe(10240);
  });

  it('parses deep links across https://mize.place, https://mize.app, and mize://', () => {
    expect(parseNativeDeepLink('https://mize.place/sync/ABCD-EFGH')).toEqual({
      kind: 'sync',
      code: 'ABCD-EFGH',
    });
    expect(parseNativeDeepLink('https://mize.app/sync/WXYZ-1234')).toEqual({
      kind: 'sync',
      code: 'WXYZ-1234',
    });
    expect(parseNativeDeepLink('mize://sync/TEST-9999')).toEqual({
      kind: 'sync',
      code: 'TEST-9999',
    });
    expect(parseNativeDeepLink('https://mize.place/recipe/abc-123')).toEqual({
      kind: 'route',
      path: '/recipe/abc-123',
    });
    expect(parseNativeDeepLink('mize://recipe/abc-123')).toEqual({
      kind: 'route',
      path: '/recipe/abc-123',
    });
    expect(parseNativeDeepLink('mize://meals')).toEqual({
      kind: 'route',
      path: '/meals',
    });
    expect(parseNativeDeepLink('mize://grocery')).toEqual({
      kind: 'route',
      path: '/grocery',
    });
    expect(parseNativeDeepLink('mize://handoff')).toEqual({
      kind: 'handoff',
    });
    expect(parseNativeDeepLink('https://evil.example/sync/1234')).toBeNull();
  });

  it('supports WKWebView History API fallback (pushState/popstate) and native asset prefixes', () => {
    // Ensure window.navigation is absent
    delete (window as unknown as { navigation?: unknown }).navigation;
    window.history.replaceState(null, '', '/');

    const cleanup = initRouter();
    try {
      expect(router.route).toEqual({ name: 'library' });

      navigate('/meals');
      expect(router.route).toEqual({ name: 'meals' });
      expect(window.location.pathname).toBe('/meals');

      navigate('/recipe/r-42?mode=shop');
      expect(router.route).toEqual({
        name: 'recipe-detail',
        id: 'r-42',
        mode: 'shop',
      });

      // Simulate browser back popstate
      window.history.replaceState(null, '', '/grocery');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(router.route).toEqual({ name: 'grocery' });

      // Even if a custom-scheme/opaque WebView rejects pushState, route still updates
      const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {
        throw new DOMException('Blocked', 'SecurityError');
      });
      try {
        navigate('/recipe/r-99');
        expect(router.route).toEqual({
          name: 'recipe-detail',
          id: 'r-99',
          mode: 'cook',
        });
      } finally {
        pushSpy.mockRestore();
      }

      // Native bundled origins strip /index.html and /assets/web prefix cleanly
      expect(parseLocation('/index.html')).toEqual({ name: 'library' });
      expect(parseLocation('/assets/web/index.html')).toEqual({
        name: 'library',
      });
      expect(parseLocation('/assets/web/meals')).toEqual({ name: 'meals' });
    } finally {
      cleanup();
    }
  });

  it('handles Android backPressed -> app.backHandled and intercepts external links via app.openExternalUrl', async () => {
    delete (window as unknown as { navigation?: unknown }).navigation;
    window.history.replaceState(null, '', '/');
    const cleanupRouter = initRouter();

    const syncCodes: string[] = [];
    let handoffCount = 0;
    const cleanupApp = initNativeAppLifecycle({
      onSyncCode: (c) => syncCodes.push(c),
      onHandoffTrigger: () => {
        handoffCount += 1;
      },
    });

    try {
      // Push warm deep link
      window.__mizeNativeEvent?.('app.deepLink', {
        url: 'mize://sync/ABCD-1234',
      });
      expect(syncCodes).toEqual(['ABCD-1234']);

      window.__mizeNativeEvent?.('app.deepLink', { url: 'mize://handoff' });
      expect(handoffCount).toBe(1);

      // Android back on library with no open dialog -> handled: false
      window.__mizeNativeEvent?.('app.backPressed', { token: 'b1' });
      expect(
        calls.find((c) => c.method === 'app.backHandled' && c.params.token === 'b1'),
      ).toEqual({
        method: 'app.backHandled',
        params: { token: 'b1', handled: false },
      });

      // Android back when a <dialog open> is present -> closes dialog and replies handled: true
      const dlg = document.createElement('dialog');
      dlg.setAttribute('open', '');
      dlg.close = vi.fn(() => dlg.removeAttribute('open'));
      document.body.appendChild(dlg);

      window.__mizeNativeEvent?.('app.backPressed', { token: 'b2' });
      expect(dlg.close).toHaveBeenCalledTimes(1);
      expect(
        calls.find((c) => c.method === 'app.backHandled' && c.params.token === 'b2'),
      ).toEqual({
        method: 'app.backHandled',
        params: { token: 'b2', handled: true },
      });

      // External link click -> app.openExternalUrl
      const a = document.createElement('a');
      a.href = 'https://seriouseats.com/test';
      a.target = '_blank';
      document.body.appendChild(a);
      a.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
      expect(
        calls.find((c) => c.method === 'app.openExternalUrl'),
      ).toEqual({
        method: 'app.openExternalUrl',
        params: { url: 'https://seriouseats.com/test' },
      });
    } finally {
      cleanupApp();
      cleanupRouter();
    }
  });
});
