/**
 * Shared Chrome 148+ shipped on-device Prompt API (`LanguageModel`) public interface:
 * text and multimodal availability checks, synchronous user-gesture downloads,
 * and schema-constrained structured prompt execution with guaranteed cleanup.
 */
import {
  assertMultimodalFitsContextWindow,
  fitTextPromptToContextWindow,
  isNotAllowedError,
  isQuotaError,
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiUnavailableError,
} from './prompt-api-budget';
import {
  acquireTaskSession,
  attachDownloadMonitor,
  destroyCachedPromptSessions,
  getLanguageModel,
  MODALITY_IO,
  warmPromptSession,
  type PromptModality,
} from './prompt-api-sessions';

export {
  destroyCachedPromptSessions,
  isNotAllowedError,
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiUnavailableError,
  warmPromptSession,
  type PromptModality,
};

export type PromptApiAvailability =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'unsupported';

interface RunStructuredPromptBase {
  systemPrompt: string;
  schema: Record<string, unknown>;
  onDownloadProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** When true, throw PromptApiModelNotReadyError unless availability() is 'available'. */
  requireAvailable?: boolean;
}

export type RunStructuredPromptArgs =
  | (RunStructuredPromptBase & {
      modality?: 'text';
      userPrompt: string;
      shrinkPrompt?: (ratio: number) => string;
    })
  | (RunStructuredPromptBase & {
      modality: 'multimodal';
      messages: LanguageModelMessage[];
    });

export async function checkPromptApiAvailability(
  modality: PromptModality = 'text',
): Promise<PromptApiAvailability> {
  const lm = getLanguageModel();
  if (!lm) return 'unsupported';
  try {
    return await lm.availability(MODALITY_IO[modality]);
  } catch {
    return 'unavailable';
  }
}

/**
 * Triggers model download directly inside a user gesture by calling `LanguageModel.create()`
 * synchronously before any `await`, then immediately destroys the probe session.
 */
export function downloadPromptModel(
  modality: PromptModality = 'text',
  options?: { onProgress?: (fraction: number) => void },
): Promise<void> {
  const lm = getLanguageModel();
  if (!lm) return Promise.reject(new PromptApiUnavailableError());

  return lm
    .create({
      ...MODALITY_IO[modality],
      monitor: attachDownloadMonitor(options?.onProgress),
    })
    .then((session) => {
      session.destroy();
    });
}

export async function runStructuredPrompt(
  args: RunStructuredPromptArgs,
): Promise<string> {
  const lm = getLanguageModel();
  if (!lm) throw new PromptApiUnavailableError();
  if (args.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const modality: PromptModality = args.modality ?? 'text';
  const availability = await lm.availability(MODALITY_IO[modality]);
  if (args.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (availability === 'unavailable') {
    throw new PromptApiUnavailableError();
  }
  if (args.requireAvailable && availability !== 'available') {
    throw new PromptApiModelNotReadyError();
  }

  const session = await acquireTaskSession(
    lm,
    modality,
    args.systemPrompt,
    args.onDownloadProgress,
    args.signal,
  );

  try {
    if (args.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    if (args.modality === 'multimodal') {
      await assertMultimodalFitsContextWindow(
        session,
        args.messages,
        args.schema,
        args.signal,
      );
      try {
        return await session.prompt(args.messages, {
          responseConstraint: args.schema,
          signal: args.signal,
        });
      } catch (err) {
        if (isQuotaError(err)) throw new PromptApiQuotaError();
        throw err;
      }
    }

    const fitted = await fitTextPromptToContextWindow(
      session,
      args.userPrompt,
      args.schema,
      args.signal,
      args.shrinkPrompt,
    );
    try {
      return await session.prompt(fitted.prompt, {
        responseConstraint: args.schema,
        signal: args.signal,
      });
    } catch (err) {
      if (isQuotaError(err)) {
        if (args.shrinkPrompt) {
          const shorter = args.shrinkPrompt(fitted.ratio * 0.5);
          if (shorter.length < fitted.prompt.length) {
            try {
              return await session.prompt(shorter, {
                responseConstraint: args.schema,
                signal: args.signal,
              });
            } catch (retryErr) {
              if (isQuotaError(retryErr)) throw new PromptApiQuotaError();
              throw retryErr;
            }
          }
        }
        throw new PromptApiQuotaError();
      }
      throw err;
    }
  } finally {
    session.destroy();
  }
}
