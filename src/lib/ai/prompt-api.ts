/**
 * Shared Chrome 148+ shipped on-device Prompt API (`LanguageModel`) public interface:
 * text and multimodal availability checks, synchronous user-gesture downloads,
 * unconstrained streaming text/OCR prompts, and schema-constrained JSON execution
 * (`omitResponseConstraintInput: true` by default) with guaranteed cleanup.
 */
import {
  assertMultimodalFitsContextWindow,
  collectPromptOutput,
  fitTextPromptToContextWindow,
  isNotAllowedError,
  isQuotaError,
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiRepetitionError,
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
  PromptApiRepetitionError,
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

interface RunPromptBase {
  systemPrompt: string;
  onDownloadProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** When true, throw PromptApiModelNotReadyError unless availability() is 'available'. */
  requireAvailable?: boolean;
  maxOutputChars?: number;
}

export type RunTextPromptArgs =
  | (RunPromptBase & {
      modality?: 'text';
      userPrompt: string;
      shrinkPrompt?: (ratio: number) => string;
    })
  | (RunPromptBase & {
      modality: 'multimodal';
      messages: LanguageModelMessage[];
    });

interface StructuredConstraintFields {
  schema: Record<string, unknown>;
  /** Defaults to true so Chrome does not inject verbose JSON Schema prose into context. */
  omitResponseConstraintInput?: boolean;
}

export type RunStructuredPromptArgs =
  | (RunPromptBase &
      StructuredConstraintFields & {
        modality?: 'text';
        userPrompt: string;
        shrinkPrompt?: (ratio: number) => string;
      })
  | (RunPromptBase &
      StructuredConstraintFields & {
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

async function runWithSession(
  args: RunTextPromptArgs,
  promptOptions: LanguageModelPromptOptions,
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
        promptOptions,
      );
      try {
        return await collectPromptOutput(
          session,
          args.messages,
          promptOptions,
          args.maxOutputChars,
        );
      } catch (err) {
        if (isQuotaError(err)) throw new PromptApiQuotaError();
        throw err;
      }
    }

    const fitted = await fitTextPromptToContextWindow(
      session,
      args.userPrompt,
      promptOptions,
      args.shrinkPrompt,
    );
    try {
      return await collectPromptOutput(
        session,
        fitted.prompt,
        promptOptions,
        args.maxOutputChars,
      );
    } catch (err) {
      if (isQuotaError(err)) {
        if (args.shrinkPrompt) {
          const shorter = args.shrinkPrompt(fitted.ratio * 0.5);
          if (shorter.length < fitted.prompt.length) {
            try {
              return await collectPromptOutput(
                session,
                shorter,
                promptOptions,
                args.maxOutputChars,
              );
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

/**
 * Runs an unconstrained plain-text Prompt API call (ideal for fast per-page OCR).
 */
export function runTextPrompt(args: RunTextPromptArgs): Promise<string> {
  const promptOptions: LanguageModelPromptOptions = args.signal
    ? { signal: args.signal }
    : {};
  return runWithSession(args, promptOptions);
}

/**
 * Runs a schema-constrained JSON Prompt API call with `omitResponseConstraintInput: true`
 * by default to save prefill tokens and context budget.
 */
export function runStructuredPrompt(
  args: RunStructuredPromptArgs,
): Promise<string> {
  const promptOptions: LanguageModelPromptOptions = {
    responseConstraint: args.schema,
    omitResponseConstraintInput: args.omitResponseConstraintInput ?? true,
    ...(args.signal ? { signal: args.signal } : {}),
  };
  return runWithSession(args, promptOptions);
}
