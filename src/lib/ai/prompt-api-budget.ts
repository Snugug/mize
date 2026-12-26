/**
 * Error types and Chrome 148+ Prompt API context-window budgeting helpers
 * using strictly `session.contextWindow`, `session.contextUsage`, and `session.measureContextUsage()`.
 */

const OUTPUT_TOKEN_RESERVE = 1200;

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
  if (typeof err !== 'object' || err === null) return false;
  const name = 'name' in err ? String(err.name) : '';
  const message = 'message' in err ? String(err.message) : '';
  return name === 'QuotaExceededError' || /quota/i.test(message);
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
  schema: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<number | null> {
  if (typeof session.measureContextUsage !== 'function') return null;
  try {
    const usage = await session.measureContextUsage(input, {
      responseConstraint: schema,
      signal,
    });
    return typeof usage === 'number' && Number.isFinite(usage) ? usage : null;
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) throw err;
    if (isQuotaError(err)) throw new PromptApiQuotaError();
    return null;
  }
}

export async function fitTextPromptToContextWindow(
  session: LanguageModelSession,
  initialPrompt: string,
  schema: Record<string, unknown>,
  signal?: AbortSignal,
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
    const usage = await measureUsageStrict(session, current, schema, signal);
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
  schema: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<void> {
  const windowSize = getFiniteContextWindow(session);
  if (windowSize === undefined) return;

  const remaining = computeRemainingBudget(session, windowSize);
  const usage = await measureUsageStrict(session, messages, schema, signal);
  if (usage !== null && usage > remaining) {
    throw new PromptApiQuotaError();
  }
}
