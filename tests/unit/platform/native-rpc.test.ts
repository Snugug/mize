import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiUnavailableError,
} from '$lib/ai/prompt-api-budget';
import {
  getNativePlatform,
  isNativeBridgeAvailable,
  type NativeCapabilities,
} from '$lib/platform/bridge';
import {
  _resetNativeCapabilitiesForTests,
  isFeatureEnabled,
  loadNativeCapabilities,
  nativeCapabilities,
} from '$lib/platform/capabilities.svelte';
import { setRuntimeFlagOverrides } from '$lib/platform/features';
import {
  _resetNativeRpcForTests,
  DEFAULT_NATIVE_RPC_TIMEOUT_MS,
  deserializeNativeError,
  getNativeErrorCode,
  installNativeBridge,
  nativeRpc,
  NativeRpcError,
  onNativeEvent,
  resolveNativeTimeoutMs,
} from '$lib/platform/native-rpc';
import { DriveAuthError } from '$lib/sync/gdrive-types';

describe('native-rpc transport, timeouts, errors, and events', () => {
  beforeEach(() => {
    _resetNativeRpcForTests();
    _resetNativeCapabilitiesForTests();
    setRuntimeFlagOverrides(null);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    _resetNativeRpcForTests();
    _resetNativeCapabilitiesForTests();
    setRuntimeFlagOverrides(null);
  });

  it('installs globals synchronously and dispatches JSON-RPC over iOS webkit messageHandler', async () => {
    const posted: string[] = [];
    const fakeWindow: Partial<Window> = {
      webkit: {
        messageHandlers: {
          mizeBridge: {
            postMessage: (msg: unknown) => {
              posted.push(String(msg));
              const req = JSON.parse(String(msg)) as { id: string; method: string };
              fakeWindow.__mizeNativeCallback?.(req.id, true, ['recipe-1']);
            },
          },
        },
      },
    };
    vi.stubGlobal('window', fakeWindow);

    installNativeBridge();
    expect(typeof fakeWindow.__mizeNativeCallback).toBe('function');
    expect(typeof fakeWindow.__mizeNativeEvent).toBe('function');
    expect(isNativeBridgeAvailable()).toBe(true);
    expect(getNativePlatform()).toBe('ios');

    const res = await nativeRpc('db.allDraftKeys', {});
    expect(res).toEqual(['recipe-1']);
    expect(posted).toHaveLength(1);
    expect(JSON.parse(posted[0])).toEqual({
      id: expect.stringMatching(/^mize-[0-9a-f-]{36}$/i),
      method: 'db.allDraftKeys',
      params: {},
    });
  });

  it('dispatches JSON-RPC over Android MizeAndroidBridge', async () => {
    const posted: string[] = [];
    const fakeWindow: Partial<Window> = {
      MizeAndroidBridge: {
        postMessage: (json: string) => {
          posted.push(json);
          const req = JSON.parse(json) as { id: string };
          fakeWindow.__mizeNativeCallback?.(req.id, true, { active: true });
        },
      },
    };
    vi.stubGlobal('window', fakeWindow);

    expect(getNativePlatform()).toBe('android');
    const res = await nativeRpc('wakelock.set', { enabled: true });
    expect(res).toEqual({ active: true });
    expect(JSON.parse(posted[0])).toEqual({
      id: expect.stringMatching(/^mize-[0-9a-f-]{36}$/i),
      method: 'wakelock.set',
      params: { enabled: true },
    });
  });

  it('enforces frozen timeout policy per contract #3 §1.2', async () => {
    expect(resolveNativeTimeoutMs('db.allRecipes', {})).toBe(
      DEFAULT_NATIVE_RPC_TIMEOUT_MS,
    );
    expect(
      resolveNativeTimeoutMs('auth.driveSignIn', { interactive: false }),
    ).toBe(DEFAULT_NATIVE_RPC_TIMEOUT_MS);
    expect(
      resolveNativeTimeoutMs('auth.driveSignIn', { interactive: true }),
    ).toBe(0);
    expect(
      resolveNativeTimeoutMs('llm.promptText', {
        systemPrompt: 's',
        prompt: 'p',
        requestId: 'r1',
      }),
    ).toBe(0);
    expect(resolveNativeTimeoutMs('llm.download', {})).toBe(0);
    expect(resolveNativeTimeoutMs('scanner.scanRecipePages', {})).toBe(0);
    expect(resolveNativeTimeoutMs('scanner.ocrImages', { images: [] })).toBe(0);
    expect(
      resolveNativeTimeoutMs('net.captureAuthenticatedPage', {
        url: 'https://example.com',
      }),
    ).toBe(0);
    expect(
      resolveNativeTimeoutMs('files.share', {
        filename: 'a.mizerecipe',
        content: '{}',
        mimeType: 'application/json',
      }),
    ).toBe(0);
    expect(resolveNativeTimeoutMs('qr.scanSyncCode', {})).toBe(0);

    vi.useFakeTimers();
    const fakeWindow: Partial<Window> = {
      MizeAndroidBridge: {
        postMessage: () => {
          // Intentionally never respond
        },
      },
    };
    vi.stubGlobal('window', fakeWindow);

    const pendingCall = nativeRpc('db.allRecipes', {});
    vi.advanceTimersByTime(DEFAULT_NATIVE_RPC_TIMEOUT_MS + 10);
    await expect(pendingCall).rejects.toMatchObject({
      name: 'TimeoutError',
      code: 'INTERNAL_ERROR',
    });
  });

  it('deserializes native error codes into typed JS Error subclasses', () => {
    const cancelled = deserializeNativeError({
      code: 'CANCELLED',
      name: 'AbortError',
      message: 'User cancelled',
    });
    expect(cancelled.name).toBe('AbortError');
    expect(getNativeErrorCode(cancelled)).toBe('CANCELLED');

    const llmCancelled = deserializeNativeError({
      code: 'LLM_CANCELLED',
      name: 'AbortError',
      message: 'Cancelled',
    });
    expect(llmCancelled.name).toBe('AbortError');

    const quota = deserializeNativeError({
      code: 'QUOTA_EXCEEDED',
      name: 'QuotaExceededError',
      message: 'Disk full',
    });
    expect(quota.name).toBe('QuotaExceededError');

    expect(
      deserializeNativeError({
        code: 'LLM_CONTEXT_EXCEEDED',
        name: 'PromptApiQuotaError',
        message: 'Too long',
      }),
    ).toBeInstanceOf(PromptApiQuotaError);

    expect(
      deserializeNativeError({
        code: 'LLM_UNAVAILABLE',
        name: 'PromptApiUnavailableError',
        message: 'No model',
      }),
    ).toBeInstanceOf(PromptApiUnavailableError);

    expect(
      deserializeNativeError({
        code: 'LLM_NOT_READY',
        name: 'PromptApiModelNotReadyError',
        message: 'Needs download',
      }),
    ).toBeInstanceOf(PromptApiModelNotReadyError);

    const authCancelled = deserializeNativeError({
      code: 'AUTH_CANCELLED',
      name: 'DriveAuthError',
      message: 'Cancelled',
    });
    expect(authCancelled).toBeInstanceOf(DriveAuthError);
    expect((authCancelled as DriveAuthError).kind).toBe('cancelled');

    const authScope = deserializeNativeError({
      code: 'AUTH_SCOPE_DENIED',
      name: 'DriveAuthError',
      message: 'Scope denied',
    });
    expect(authScope).toBeInstanceOf(DriveAuthError);
    expect((authScope as DriveAuthError).kind).toBe('scope_denied');

    const authRevoked = deserializeNativeError({
      code: 'AUTH_REVOKED',
      name: 'DriveAuthError',
      message: 'Revoked',
    });
    expect(authRevoked).toBeInstanceOf(DriveAuthError);
    expect(getNativeErrorCode(authRevoked)).toBe('AUTH_REVOKED');

    const perm = deserializeNativeError({
      code: 'PERMISSION_DENIED',
      name: 'PermissionDeniedError',
      message: 'Camera denied',
    });
    expect(perm).toBeInstanceOf(NativeRpcError);
    expect(getNativeErrorCode(perm)).toBe('PERMISSION_DENIED');
  });

  it('delivers push events and buffers early native:handoff / app.deepLink events', () => {
    const fakeWindow: Partial<Window> = {
      MizeAndroidBridge: { postMessage: () => {} },
    };
    vi.stubGlobal('window', fakeWindow);
    installNativeBridge();

    // Fire deep link before any listener subscribes
    fakeWindow.__mizeNativeEvent?.('app.deepLink', {
      url: 'https://mize.place/sync/ABCD-EFGH',
    });

    const receivedDeepLinks: string[] = [];
    const unsubDeepLink = onNativeEvent('app.deepLink', (p) => {
      receivedDeepLinks.push(p.url);
    });
    expect(receivedDeepLinks).toEqual(['https://mize.place/sync/ABCD-EFGH']);

    const progressValues: number[] = [];
    const unsubProg = onNativeEvent('llm:downloadProgress', (p) => {
      progressValues.push(p.fraction);
    });
    fakeWindow.__mizeNativeEvent?.('llm:downloadProgress', { fraction: 0.25 });
    fakeWindow.__mizeNativeEvent?.('llm:downloadProgress', { fraction: 0.75 });
    expect(progressValues).toEqual([0.25, 0.75]);

    unsubDeepLink();
    unsubProg();
  });

  it('loads app.getCapabilities and allows runtime flagOverrides only to disable enabled flags', async () => {
    const mockCaps: NativeCapabilities = {
      platform: 'ios',
      osVersion: '26.0',
      appVersion: '1.0.0',
      buildNumber: '42',
      llmAvailability: 'available',
      llmProvider: 'apple-foundation-models',
      hasDocumentScanner: true,
      hasQrScanner: true,
      driveAuthConfigured: true,
      flagOverrides: {
        serviceWorker: false,
        nativeLlm: true, // cannot re-enable compile-time false flag in web test env
      },
    };

    const fakeWindow: Partial<Window> = {
      webkit: {
        messageHandlers: {
          mizeBridge: {
            postMessage: (json: unknown) => {
              const req = JSON.parse(String(json)) as { id: string };
              fakeWindow.__mizeNativeCallback?.(req.id, true, mockCaps);
            },
          },
        },
      },
    };
    vi.stubGlobal('window', fakeWindow);

    const caps = await loadNativeCapabilities();
    expect(caps).toEqual(mockCaps);
    expect(nativeCapabilities.loaded).toBe(true);
    expect(nativeCapabilities.available).toBe(true);

    // Compile-time enabled `serviceWorker` disabled by runtime override:
    expect(isFeatureEnabled('serviceWorker')).toBe(false);
    // Compile-time disabled `nativeLlm` CANNOT be re-enabled by runtime override:
    expect(isFeatureEnabled('nativeLlm')).toBe(false);
    // Compile-time enabled `byokGemini` remains enabled when not overridden:
    expect(isFeatureEnabled('byokGemini')).toBe(true);
  });
});
