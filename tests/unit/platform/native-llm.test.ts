import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/platform/features', async (importOriginal) => {
  const orig = await importOriginal<typeof import('$lib/platform/features')>();
  let nativeLlmEnabled = true;
  return {
    ...orig,
    FEATURE_BYOK_GEMINI: false,
    FEATURE_NATIVE_LLM: true,
    FEATURE_NATIVE_URL_FETCH: true,
    FEATURE_NATIVE_OCR_SCANNER: true,
    IS_NATIVE: true,
    IS_WEB: false,
    FEATURES: {
      ...orig.FEATURES,
      byokGemini: false,
      nativeLlm: true,
      nativeUrlFetch: true,
      nativeOcrScanner: true,
    },
    isFeatureEnabled: (flag: string) => {
      if (flag === 'byokGemini') return false;
      if (flag === 'nativeLlm') return nativeLlmEnabled;
      return true;
    },
    __setNativeLlmEnabledForTest: (enabled: boolean) => {
      nativeLlmEnabled = enabled;
    },
  };
});

import {
  checkNativeLlmAvailability,
  downloadNativeLlmModel,
  runNativeLlmPrompt,
} from '$lib/ai/native-llm';
import { PromptApiUnavailableError } from '$lib/ai/prompt-api-budget';
import { executeRecipeImport, resolveImportGate } from '$lib/import/import-runner';
import * as featuresMod from '$lib/platform/features';
import {
  _resetNativeRpcForTests,
  installNativeBridge,
} from '$lib/platform/native-rpc';

const setNativeLlmEnabled = (
  featuresMod as unknown as {
    __setNativeLlmEnabledForTest: (enabled: boolean) => void;
  }
).__setNativeLlmEnabledForTest;

describe('native on-device LLM bridge and unavailable gating', () => {
  let calls: Array<{ method: string; params: Record<string, unknown> }>;
  let handler: (
    method: string,
    params: Record<string, unknown>,
    win: Partial<Window>,
  ) => { ok: boolean; value: unknown } | 'defer';
  let fakeWindow: Partial<Window>;

  beforeEach(() => {
    _resetNativeRpcForTests();
    setNativeLlmEnabled(true);
    calls = [];
    handler = () => ({ ok: true, value: null });
    fakeWindow = {
      webkit: {
        messageHandlers: {
          mizeBridge: {
            postMessage: (json: unknown) => {
              const req = JSON.parse(String(json)) as {
                id: string;
                method: string;
                params: Record<string, unknown>;
              };
              calls.push({ method: req.method, params: req.params });
              const reply = handler(req.method, req.params, fakeWindow);
              if (reply !== 'defer') {
                fakeWindow.__mizeNativeCallback?.(req.id, reply.ok, reply.value);
              }
            },
          },
        },
      },
    };
    vi.stubGlobal('window', fakeWindow);
    installNativeBridge();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    _resetNativeRpcForTests();
    setNativeLlmEnabled(true);
  });

  it('forwards llm.availability, llm.download + llm:downloadProgress, and llm.promptText + llm.cancel', async () => {
    const progress: number[] = [];
    let pendingPromptId = '';

    handler = (method, params, win) => {
      if (method === 'llm.availability') {
        return { ok: true, value: 'available' };
      }
      if (method === 'llm.download') {
        win.__mizeNativeEvent?.('llm:downloadProgress', { fraction: 0.4 });
        win.__mizeNativeEvent?.('llm:downloadProgress', { fraction: 1.0 });
        return { ok: true, value: { status: 'available' } };
      }
      if (method === 'llm.promptText') {
        if (params.prompt === 'abort-me') {
          pendingPromptId = calls.length > 0 ? `mize-${calls.length}` : '';
          return 'defer';
        }
        return { ok: true, value: { text: '{"ok":true}' } };
      }
      if (method === 'llm.cancel') {
        if (pendingPromptId) {
          win.__mizeNativeCallback?.(pendingPromptId, false, {
            code: 'LLM_CANCELLED',
            name: 'AbortError',
            message: 'Cancelled',
          });
        }
        return { ok: true, value: null };
      }
      return { ok: true, value: null };
    };

    expect(await checkNativeLlmAvailability()).toBe('available');

    const status = await downloadNativeLlmModel({
      onProgress: (f) => progress.push(f),
    });
    expect(status).toBe('available');
    expect(progress).toEqual([0.4, 1.0]);

    const text = await runNativeLlmPrompt({
      systemPrompt: 'sys',
      userPrompt: 'hello',
      responseSchema: { type: 'object' },
      requireAvailable: true,
    });
    expect(text).toBe('{"ok":true}');

    // Abort triggers llm.cancel with matching requestId
    const ac = new AbortController();
    const abortedRun = runNativeLlmPrompt({
      systemPrompt: 'sys',
      userPrompt: 'abort-me',
      signal: ac.signal,
    });
    // Allow llm.availability to resolve and llm.promptText to dispatch
    await Promise.resolve();
    await Promise.resolve();
    ac.abort();
    await expect(abortedRun).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.some((c) => c.method === 'llm.cancel')).toBe(true);
  });

  it('retries once with shrunk prompt on LLM_CONTEXT_EXCEEDED', async () => {
    let promptCalls = 0;
    handler = (method) => {
      if (method === 'llm.availability') return { ok: true, value: 'available' };
      if (method === 'llm.promptText') {
        promptCalls += 1;
        if (promptCalls === 1) {
          return {
            ok: false,
            value: {
              code: 'LLM_CONTEXT_EXCEEDED',
              name: 'PromptApiQuotaError',
              message: 'Context exceeded',
            },
          };
        }
        return { ok: true, value: { text: '{"shrunk":true}' } };
      }
      return { ok: true, value: null };
    };

    const res = await runNativeLlmPrompt({
      systemPrompt: 'sys',
      userPrompt: 'x'.repeat(200),
      shrinkPrompt: (ratio) => 'x'.repeat(Math.floor(200 * ratio)),
    });
    expect(res).toBe('{"shrunk":true}');
    expect(promptCalls).toBe(2);
  });

  it('disables URL, Scan, and Text AI import modes cleanly when native LLM is unavailable or disabled (keeping File enabled)', async () => {
    // Unavailable native LLM -> URL/Scan/Text return 'unavailable' (NEVER 'key'), File returns 'none'
    expect(
      resolveImportGate('file', false, 'unavailable', 'unavailable', {
        byokGemini: false,
        nativeUrlFetch: true,
      }),
    ).toBe('none');
    expect(
      resolveImportGate('url', false, 'unavailable', 'unavailable', {
        byokGemini: false,
        nativeUrlFetch: true,
      }),
    ).toBe('unavailable');
    expect(
      resolveImportGate('scan', false, 'unavailable', 'unavailable', {
        byokGemini: false,
        nativeUrlFetch: true,
      }),
    ).toBe('unavailable');
    expect(
      resolveImportGate('text', false, 'unavailable', 'unavailable', {
        byokGemini: false,
        nativeUrlFetch: true,
      }),
    ).toBe('unavailable');

    // Downloadable -> download gate for URL/Scan/Text
    expect(
      resolveImportGate('url', false, 'downloadable', 'downloadable', {
        byokGemini: false,
        nativeUrlFetch: true,
      }),
    ).toBe('download');

    // Runtime flagOverride disabling nativeLlm -> checkNativeLlmAvailability returns unavailable & rejects raw import
    setNativeLlmEnabled(false);
    expect(await checkNativeLlmAvailability()).toBe('unavailable');
    await expect(
      runNativeLlmPrompt({ systemPrompt: 's', userPrompt: 'p' }),
    ).rejects.toBeInstanceOf(PromptApiUnavailableError);

    // Attempting URL or Text import when native LLM is unavailable throws prompt_api_unavailable (no raw fallback!)
    await expect(
      executeRecipeImport({ mode: 'url', url: 'https://example.com/recipe' }),
    ).rejects.toMatchObject({ code: 'prompt_api_unavailable' });
    await expect(
      executeRecipeImport({ mode: 'text', text: '1 cup flour\nBake at 350F.' }),
    ).rejects.toMatchObject({ code: 'prompt_api_unavailable' });
  });
});
