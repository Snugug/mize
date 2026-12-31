/**
 * Native on-device LLM bridge client (`llm.*` RPCs: Apple FoundationModels on iOS,
 * ML Kit GenAI Prompt API / Gemini Nano on Android) with `llm:downloadProgress`
 * forwarding and AbortSignal -> `llm.cancel` integration.
 */
import {
  isNativeBridgeAvailable,
  type NativeLlmAvailability,
} from '$lib/platform/bridge';
import { FEATURE_NATIVE_LLM, isFeatureEnabled } from '$lib/platform/features';
import { nativeRpc, onNativeEvent } from '$lib/platform/native-rpc';
import {
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiUnavailableError,
} from './prompt-api-budget';

export type { NativeLlmAvailability };

export function isNativeLlmActive(): boolean {
  return (
    FEATURE_NATIVE_LLM &&
    isFeatureEnabled('nativeLlm') &&
    isNativeBridgeAvailable()
  );
}

export async function checkNativeLlmAvailability(): Promise<NativeLlmAvailability> {
  if (!isNativeLlmActive()) {
    return 'unavailable';
  }
  try {
    return await nativeRpc('llm.availability', {});
  } catch {
    return 'unavailable';
  }
}

/**
 * Triggers native on-device model download (AICore / Gemini Nano on Android;
 * status check on iOS) and forwards `llm:downloadProgress` push events.
 */
export async function downloadNativeLlmModel(options?: {
  onProgress?: (fraction: number) => void;
}): Promise<NativeLlmAvailability> {
  if (!isNativeLlmActive()) {
    throw new PromptApiUnavailableError('On-device AI is not available on this device.');
  }

  const unsub = onNativeEvent('llm:downloadProgress', (payload) => {
    if (
      payload &&
      typeof payload.fraction === 'number' &&
      Number.isFinite(payload.fraction)
    ) {
      options?.onProgress?.(Math.min(1, Math.max(0, payload.fraction)));
    }
  });

  try {
    const res = await nativeRpc('llm.download', {});
    return res.status;
  } finally {
    unsub();
  }
}

export interface NativeLlmPromptArgs {
  systemPrompt: string;
  userPrompt: string;
  responseSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  requireAvailable?: boolean;
  maxOutputChars?: number;
  shrinkPrompt?: (ratio: number) => string;
}

async function callPromptTextOnce(args: {
  systemPrompt: string;
  prompt: string;
  responseSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  maxOutputChars?: number;
}): Promise<string> {
  if (args.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const requestId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `llm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const onAbort = (): void => {
    void nativeRpc('llm.cancel', { requestId }).catch(() => {});
  };
  args.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await nativeRpc('llm.promptText', {
      systemPrompt: args.systemPrompt,
      prompt: args.prompt,
      ...(args.responseSchema ? { responseSchema: args.responseSchema } : {}),
      requestId,
      ...(args.maxOutputChars !== undefined
        ? { maxOutputChars: args.maxOutputChars }
        : {}),
    });
    if (args.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return res.text;
  } finally {
    args.signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Executes a text or JSON-schema-guided prompt against the native on-device LLM,
 * honoring AbortSignal via `llm.cancel` and retrying once with a shrunk prompt
 * on `LLM_CONTEXT_EXCEEDED`.
 */
export async function runNativeLlmPrompt(
  args: NativeLlmPromptArgs,
): Promise<string> {
  if (!isNativeLlmActive()) {
    throw new PromptApiUnavailableError('On-device AI is not available on this device.');
  }
  if (args.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const availability = await checkNativeLlmAvailability();
  if (args.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (availability === 'unavailable') {
    throw new PromptApiUnavailableError('On-device AI is not available on this device.');
  }
  if (args.requireAvailable && availability !== 'available') {
    throw new PromptApiModelNotReadyError();
  }

  try {
    return await callPromptTextOnce({
      systemPrompt: args.systemPrompt,
      prompt: args.userPrompt,
      responseSchema: args.responseSchema,
      signal: args.signal,
      maxOutputChars: args.maxOutputChars,
    });
  } catch (err) {
    if (err instanceof PromptApiQuotaError && args.shrinkPrompt) {
      const shorter = args.shrinkPrompt(0.5);
      if (shorter.length < args.userPrompt.length) {
        return callPromptTextOnce({
          systemPrompt: args.systemPrompt,
          prompt: shorter,
          responseSchema: args.responseSchema,
          signal: args.signal,
          maxOutputChars: args.maxOutputChars,
        });
      }
    }
    throw err;
  }
}

export function cancelNativeLlmRequest(requestId: string): Promise<null> {
  return nativeRpc('llm.cancel', { requestId });
}
