/**
 * Shared Chrome 148+ shipped on-device Prompt API (`LanguageModel`) public interface:
 * text and multimodal availability checks, synchronous user-gesture downloads,
 * unconstrained streaming text/OCR prompts, and schema-constrained JSON execution
 * (`omitResponseConstraintInput: true` by default) with guaranteed cleanup.
 */
import { isNativeBridgeAvailable } from '$lib/platform/bridge';
import { FEATURE_NATIVE_LLM, IS_NATIVE } from '$lib/platform/features';
import {
  checkNativeLlmAvailability,
  downloadNativeLlmModel,
  isNativeLlmActive,
  runNativeLlmPrompt,
} from './native-llm';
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
  warmPromptSession as warmChromePromptSession,
  type PromptModality,
} from './prompt-api-sessions';

export function warmPromptSession(
  modality: PromptModality,
  systemPrompt: string,
): Promise<void> {
  if (IS_NATIVE || (FEATURE_NATIVE_LLM && isNativeBridgeAvailable())) {
    return Promise.resolve();
  }
  return warmChromePromptSession(modality, systemPrompt);
}

export {
  destroyCachedPromptSessions,
  isNotAllowedError,
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiRepetitionError,
  PromptApiUnavailableError,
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
  if (FEATURE_NATIVE_LLM && isNativeBridgeAvailable()) {
    return checkNativeLlmAvailability();
  }
  if (IS_NATIVE) {
    return 'unavailable';
  }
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
 * On native builds, delegates to `llm.download` and forwards `llm:downloadProgress`.
 */
export function downloadPromptModel(
  modality: PromptModality = 'text',
  options?: { onProgress?: (fraction: number) => void },
): Promise<void> {
  if (FEATURE_NATIVE_LLM && isNativeBridgeAvailable()) {
    return downloadNativeLlmModel(options).then(() => undefined);
  }
  if (IS_NATIVE) {
    return Promise.reject(
      new PromptApiUnavailableError('On-device AI is not available on this device.'),
    );
  }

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
  if (FEATURE_NATIVE_LLM && isNativeBridgeAvailable()) {
    if (!isNativeLlmActive()) {
      throw new PromptApiUnavailableError(
        'On-device AI is not available on this device.',
      );
    }
    if (args.modality === 'multimodal') {
      throw new PromptApiUnavailableError(
        'Multimodal prompts must be OCR-extracted via native scanner before calling native LLM.',
      );
    }
    const responseSchema =
      promptOptions.responseConstraint &&
      !(promptOptions.responseConstraint instanceof RegExp)
        ? promptOptions.responseConstraint
        : undefined;
    return runNativeLlmPrompt({
      systemPrompt: args.systemPrompt,
      userPrompt: args.userPrompt,
      responseSchema,
      signal: args.signal,
      requireAvailable: args.requireAvailable,
      maxOutputChars: args.maxOutputChars,
      shrinkPrompt: args.shrinkPrompt,
    });
  }
  if (IS_NATIVE) {
    throw new PromptApiUnavailableError(
      'On-device AI is not available on this device.',
    );
  }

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
