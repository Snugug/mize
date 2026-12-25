/**
 * Chrome on-device Prompt API (`LanguageModel`) wrapper aligned with Chrome 148+ guidance:
 * availability checks, download progress monitoring, base-session cloning,
 * contextWindow/contextUsage/measureContextUsage budgeting (with legacy fallback),
 * signal strictly on prompt() (never create()), and guaranteed destroy().
 */
import { PromptApiUnavailableError } from './recipe-schema';

export type PromptApiAvailability =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'unsupported';

const MODEL_IO = {
  expectedInputs: [{ type: 'text' as const, languages: ['en'] }],
  expectedOutputs: [{ type: 'text' as const, languages: ['en'] }],
};

const OUTPUT_TOKEN_RESERVE = 1200;

let cachedBaseKey: string | null = null;
let cachedBaseSession: LanguageModelSession | null = null;

function getLanguageModel(): LanguageModelStatic | undefined {
  return 'LanguageModel' in globalThis && globalThis.LanguageModel
    ? globalThis.LanguageModel
    : undefined;
}

function attachDownloadMonitor(
  onProgress?: (pct: number) => void,
): ((monitor: LanguageModelCreateMonitor) => void) | undefined {
  if (!onProgress) return undefined;
  return (monitor) => {
    monitor.addEventListener('downloadprogress', (event) => {
      if (event.total > 0) {
        const pct = Math.min(
          100,
          Math.max(0, Math.round((event.loaded / event.total) * 100)),
        );
        onProgress(pct);
      } else if (event.loaded >= 0 && event.loaded <= 1) {
        onProgress(Math.round(event.loaded * 100));
      }
    });
  };
}

async function resolveSamplingOptions(
  lm: LanguageModelStatic,
): Promise<{ temperature: number; topK: number } | Record<string, never>> {
  if (typeof lm.params !== 'function') return {};
  const params = await lm.params().catch(() => null);
  if (!params) return {};
  return {
    temperature: Math.min(0.2, params.maxTemperature),
    topK: Math.max(1, Math.min(3, params.maxTopK)),
  };
}

export function destroyCachedPromptSession(): void {
  cachedBaseSession?.destroy();
  cachedBaseSession = null;
  cachedBaseKey = null;
}

export async function checkPromptApiAvailability(): Promise<PromptApiAvailability> {
  const lm = getLanguageModel();
  if (!lm) return 'unsupported';
  try {
    return await lm.availability(MODEL_IO);
  } catch {
    return 'unavailable';
  }
}

export async function downloadPromptModel(options?: {
  onProgress?: (pct: number) => void;
}): Promise<void> {
  const lm = getLanguageModel();
  if (!lm) throw new PromptApiUnavailableError();

  const session = await lm.create({
    ...MODEL_IO,
    monitor: attachDownloadMonitor(options?.onProgress),
  });
  session.destroy();
}

export interface RunStructuredPromptArgs {
  systemPrompt: string;
  userPrompt: string;
  schema: Record<string, unknown>;
  onDownloadProgress?: (pct: number) => void;
  signal?: AbortSignal;
  shrinkPrompt?: (ratio: number) => string;
}

function isQuotaError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const name = 'name' in err ? String(err.name) : '';
  const message = 'message' in err ? String(err.message) : '';
  return name === 'QuotaExceededError' || /quota/i.test(message);
}

function getContextWindow(session: LanguageModelSession): number | undefined {
  return typeof session.contextWindow === 'number'
    ? session.contextWindow
    : typeof session.inputQuota === 'number'
      ? session.inputQuota
      : undefined;
}

function getContextUsage(session: LanguageModelSession): number {
  return typeof session.contextUsage === 'number'
    ? session.contextUsage
    : typeof session.inputUsage === 'number'
      ? session.inputUsage
      : 0;
}

async function measurePromptUsage(
  session: LanguageModelSession,
  input: string,
  options: LanguageModelPromptOptions,
): Promise<number | null> {
  if (typeof session.measureContextUsage === 'function') {
    return session.measureContextUsage(input, options);
  }
  if (typeof session.measureInputUsage === 'function') {
    return session.measureInputUsage(input, options);
  }
  return null;
}

async function fitPromptToContextWindow(
  session: LanguageModelSession,
  initialPrompt: string,
  schema: Record<string, unknown>,
  signal?: AbortSignal,
  shrinkPrompt?: (ratio: number) => string,
): Promise<{ prompt: string; ratio: number }> {
  const windowSize = getContextWindow(session);
  if (!shrinkPrompt || windowSize === undefined) {
    return { prompt: initialPrompt, ratio: 1 };
  }

  const remaining = Math.max(
    256,
    windowSize - getContextUsage(session) - OUTPUT_TOKEN_RESERVE,
  );
  let current = initialPrompt;
  let ratio = 1;

  for (let attempt = 0; attempt < 3; attempt++) {
    let usage: number | null;
    try {
      usage = await measurePromptUsage(session, current, {
        responseConstraint: schema,
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      return { prompt: current, ratio };
    }
    if (usage === null || usage <= remaining) return { prompt: current, ratio };
    ratio *= Math.max(0.35, (remaining / usage) * 0.85);
    const next = shrinkPrompt(ratio);
    if (next.length >= current.length) return { prompt: current, ratio };
    current = next;
  }

  return { prompt: current, ratio };
}

async function acquireTaskSession(
  lm: LanguageModelStatic,
  systemPrompt: string,
  onDownloadProgress?: (pct: number) => void,
): Promise<LanguageModelSession> {
  if (
    cachedBaseSession &&
    cachedBaseKey === systemPrompt &&
    typeof cachedBaseSession.clone === 'function'
  ) {
    try {
      return await cachedBaseSession.clone();
    } catch {
      destroyCachedPromptSession();
    }
  }

  const sampling = await resolveSamplingOptions(lm);
  const created = await lm.create({
    ...MODEL_IO,
    ...sampling,
    initialPrompts: [{ role: 'system', content: systemPrompt }],
    monitor: attachDownloadMonitor(onDownloadProgress),
  });

  if (typeof created.clone === 'function') {
    destroyCachedPromptSession();
    cachedBaseSession = created;
    cachedBaseKey = systemPrompt;
    try {
      return await created.clone();
    } catch {
      destroyCachedPromptSession();
      return lm.create({
        ...MODEL_IO,
        ...sampling,
        initialPrompts: [{ role: 'system', content: systemPrompt }],
      });
    }
  }

  return created;
}

export async function runStructuredPrompt(
  args: RunStructuredPromptArgs,
): Promise<string> {
  const lm = getLanguageModel();
  if (!lm) throw new PromptApiUnavailableError();
  if (args.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const availability = await lm.availability(MODEL_IO);
  if (availability === 'unavailable') {
    throw new PromptApiUnavailableError();
  }

  const session = await acquireTaskSession(
    lm,
    args.systemPrompt,
    args.onDownloadProgress,
  );

  try {
    if (args.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const fitted = await fitPromptToContextWindow(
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
              if (isQuotaError(retryErr)) {
                throw new Error(
                  'This page is too long for on-device AI. Try importing page metadata instead.',
                );
              }
              throw retryErr;
            }
          }
        }
        throw new Error(
          'This page is too long for on-device AI. Try importing page metadata instead.',
        );
      }
      throw err;
    }
  } finally {
    session.destroy();
  }
}
