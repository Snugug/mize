/**
 * Extension text-only Prompt API adapter built directly on Mize's shared
 * shipped Chrome 148+ runtime (`$lib/ai/prompt-api`).
 */
import {
  checkPromptApiAvailability as checkCoreAvailability,
  destroyCachedPromptSessions,
  downloadPromptModel as downloadCoreModel,
  PromptApiQuotaError,
  runStructuredPrompt as runCoreStructuredPrompt,
  type PromptApiAvailability,
} from '$lib/ai/prompt-api';

export type { PromptApiAvailability };

export interface RunStructuredPromptArgs {
  systemPrompt: string;
  userPrompt: string;
  schema: Record<string, unknown>;
  onDownloadProgress?: (pct: number) => void;
  signal?: AbortSignal;
  shrinkPrompt?: (ratio: number) => string;
}

const QUOTA_ERROR_MESSAGE =
  'This page is too long for on-device AI. Try importing page metadata instead.';

export function destroyCachedPromptSession(): void {
  destroyCachedPromptSessions();
}

export function checkPromptApiAvailability(): Promise<PromptApiAvailability> {
  return checkCoreAvailability('text');
}

export function downloadPromptModel(options?: {
  onProgress?: (pct: number) => void;
}): Promise<void> {
  return downloadCoreModel('text', {
    onProgress: options?.onProgress
      ? (fraction) => options.onProgress?.(Math.round(fraction * 100))
      : undefined,
  });
}

export async function runStructuredPrompt(
  args: RunStructuredPromptArgs,
): Promise<string> {
  try {
    return await runCoreStructuredPrompt({
      modality: 'text',
      systemPrompt: args.systemPrompt,
      userPrompt: args.userPrompt,
      schema: args.schema,
      signal: args.signal,
      shrinkPrompt: args.shrinkPrompt,
      onDownloadProgress: args.onDownloadProgress
        ? (fraction) => args.onDownloadProgress?.(Math.round(fraction * 100))
        : undefined,
    });
  } catch (err) {
    if (err instanceof PromptApiQuotaError) {
      throw new Error(QUOTA_ERROR_MESSAGE);
    }
    throw err;
  }
}
