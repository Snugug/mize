/**
 * Error types, Chrome 148+ Prompt API context-window budgeting, and streaming
 * output collection with repetition-loop / runaway-length protection.
 */

const OUTPUT_TOKEN_RESERVE = 1200;
const DEFAULT_MAX_OUTPUT_CHARS = 16_000;
const MIN_LOOP_UNIT = 12;
const MAX_LOOP_UNIT = 120;
const LOOP_REPEATS = 5;

export class PromptApiUnavailableError extends Error {
  constructor(
    message = 'Chrome on-device Prompt API (LanguageModel) is unavailable.',
  ) {
    super(message);
    this.name = 'PromptApiUnavailableError';
  }
}

export class PromptApiModelNotReadyError extends Error {
  constructor(
    message = 'On-device AI model must be downloaded before running.',
  ) {
    super(message);
    this.name = 'PromptApiModelNotReadyError';
  }
}

export class PromptApiQuotaError extends Error {
  constructor(message = 'Input exceeds on-device AI context window.') {
    super(message);
    this.name = 'PromptApiQuotaError';
  }
}

export class PromptApiRepetitionError extends Error {
  constructor(
    message = 'On-device AI entered a repetition loop. Try again or use a Gemini API key.',
  ) {
    super(message);
    this.name = 'PromptApiRepetitionError';
  }
}

export function isNotAllowedError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    err.name === 'NotAllowedError'
  );
}

export function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    err.name === 'AbortError'
  );
}

export function isQuotaError(err: unknown): boolean {
  if (typeof err === 'object' || err === null) {
    if (err === null) return false;
  } else {
    return false;
  }
  const name = 'name' in err ? String(err.name) : '';
  const message = 'message' in err ? String(err.message) : '';
  return name === 'QuotaExceededError' || /quota/i.test(message);
}

/**
 * Detects runaway whitespace floods or 5+ consecutive exact repeats of a 12–120 char phrase
 * at the tail of streaming model output so stuck generations terminate immediately.
 */
export function hasRepetitionLoop(text: string): boolean {
  const len = text.length;
  if (len < MIN_LOOP_UNIT * LOOP_REPEATS) return false;
  if (/\s{120,}$/.test(text)) return true;

  const maxUnit = Math.min(MAX_LOOP_UNIT, Math.floor(len / LOOP_REPEATS));
  for (let unit = MIN_LOOP_UNIT; unit <= maxUnit; unit++) {
    const sample = text.slice(len - unit);
    let matches = true;
    for (let r = 2; r <= LOOP_REPEATS; r++) {
      if (text.slice(len - unit * r, len - unit * (r - 1)) !== sample) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

/**
 * Runs `session.promptStreaming()` (falling back to `session.prompt()`) with a linked
 * local AbortController so repetition loops or runaway output abort inference immediately.
 */
export async function collectPromptOutput(
  session: LanguageModelSession,
  input: string | LanguageModelMessage[],
  options: LanguageModelPromptOptions,
  maxOutputChars = DEFAULT_MAX_OUTPUT_CHARS,
): Promise<string> {
  if (typeof session.promptStreaming !== 'function') {
    return session.prompt(input, options);
  }

  const guardController = new AbortController();
  const externalSignal = options.signal;
  const onExternalAbort = () => guardController.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let output = '';
  let trippedGuard = false;
  try {
    const stream = session.promptStreaming(input, {
      ...options,
      signal: guardController.signal,
    });
    for await (const chunk of stream) {
      output += chunk;
      if (output.length > maxOutputChars || hasRepetitionLoop(output)) {
        trippedGuard = true;
        guardController.abort();
        throw new PromptApiRepetitionError();
      }
    }
    return output;
  } catch (err) {
    if (trippedGuard) throw new PromptApiRepetitionError();
    throw err;
  } finally {
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function getFiniteContextWindow(session: LanguageModelSession): number | undefined {
  return typeof session.contextWindow === 'number' &&
    Number.isFinite(session.contextWindow) &&
    session.contextWindow > 0
    ? session.contextWindow
    : undefined;
}

function computeRemainingBudget(
  session: LanguageModelSession,
  windowSize: number,
): number {
  const used =
    typeof session.contextUsage === 'number' &&
    Number.isFinite(session.contextUsage)
      ? Math.max(0, session.contextUsage)
      : 0;
  const hardRemaining = Math.max(0, windowSize - used);
  const reserve = Math.min(OUTPUT_TOKEN_RESERVE, Math.floor(hardRemaining * 0.4));
  return Math.max(1, hardRemaining - reserve);
}

async function measureUsageStrict(
  session: LanguageModelSession,
  input: string | LanguageModelMessage[],
  options: LanguageModelPromptOptions,
): Promise<number | null> {
  if (typeof session.measureContextUsage !== 'function') return null;
  try {
    const usage = await session.measureContextUsage(input, options);
    return typeof usage === 'number' && Number.isFinite(usage) ? usage : null;
  } catch (err) {
    if (options.signal?.aborted || isAbortError(err)) throw err;
    if (isQuotaError(err)) throw new PromptApiQuotaError();
    return null;
  }
}

export async function fitTextPromptToContextWindow(
  session: LanguageModelSession,
  initialPrompt: string,
  options: LanguageModelPromptOptions,
  shrinkPrompt?: (ratio: number) => string,
): Promise<{ prompt: string; ratio: number }> {
  const windowSize = getFiniteContextWindow(session);
  if (!shrinkPrompt || windowSize === undefined) {
    return { prompt: initialPrompt, ratio: 1 };
  }

  const remaining = computeRemainingBudget(session, windowSize);
  let current = initialPrompt;
  let ratio = 1;

  for (let attempt = 0; attempt < 3; attempt++) {
    const usage = await measureUsageStrict(session, current, options);
    if (usage === null || usage <= remaining) {
      return { prompt: current, ratio };
    }
    ratio *= Math.max(0.35, (remaining / usage) * 0.85);
    const next = shrinkPrompt(ratio);
    if (next.length >= current.length) {
      return { prompt: current, ratio };
    }
    current = next;
  }

  return { prompt: current, ratio };
}

export async function assertMultimodalFitsContextWindow(
  session: LanguageModelSession,
  messages: LanguageModelMessage[],
  options: LanguageModelPromptOptions,
): Promise<void> {
  const windowSize = getFiniteContextWindow(session);
  if (windowSize === undefined) return;

  const remaining = computeRemainingBudget(session, windowSize);
  const usage = await measureUsageStrict(session, messages, options);
  if (usage !== null && usage > remaining) {
    throw new PromptApiQuotaError();
  }
}
