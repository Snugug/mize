/**
 * Chrome on-device Prompt API (`LanguageModel`) wrapper:
 * availability checks, download progress monitoring, clamped params, quota fitting, and guaranteed destroy().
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

function getLanguageModel(): LanguageModelStatic | undefined {
  return typeof globalThis.LanguageModel !== 'undefined'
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
  signal?: AbortSignal;
}): Promise<void> {
  const lm = getLanguageModel();
  if (!lm) throw new PromptApiUnavailableError();

  const session = await lm.create({
    ...MODEL_IO,
    signal: options?.signal,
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

async function fitPromptToQuota(
  session: LanguageModelSession,
  initialPrompt: string,
  schema: Record<string, unknown>,
  signal?: AbortSignal,
  shrinkPrompt?: (ratio: number) => string,
): Promise<{ prompt: string; ratio: number }> {
  if (
    !shrinkPrompt ||
    typeof session.measureInputUsage !== 'function' ||
    typeof session.inputQuota !== 'number'
  ) {
    return { prompt: initialPrompt, ratio: 1 };
  }

  const remaining = Math.max(
    256,
    session.inputQuota - (session.inputUsage ?? 0) - OUTPUT_TOKEN_RESERVE,
  );
  let current = initialPrompt;
  let ratio = 1;

  for (let attempt = 0; attempt < 3; attempt++) {
    let usage: number;
    try {
      usage = await session.measureInputUsage(current, {
        responseConstraint: schema,
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      return { prompt: current, ratio };
    }
    if (usage <= remaining) return { prompt: current, ratio };
    ratio *= Math.max(0.35, (remaining / usage) * 0.85);
    const next = shrinkPrompt(ratio);
    if (next.length >= current.length) return { prompt: current, ratio };
    current = next;
  }

  return { prompt: current, ratio };
}

export async function runStructuredPrompt(
  args: RunStructuredPromptArgs,
): Promise<string> {
  const lm = getLanguageModel();
  if (!lm) throw new PromptApiUnavailableError();

  const availability = await lm.availability(MODEL_IO);
  if (availability === 'unavailable') {
    throw new PromptApiUnavailableError();
  }

  const sampling = await resolveSamplingOptions(lm);
  const session = await lm.create({
    ...MODEL_IO,
    ...sampling,
    initialPrompts: [{ role: 'system', content: args.systemPrompt }],
    signal: args.signal,
    monitor: attachDownloadMonitor(args.onDownloadProgress),
  });

  try {
    const fitted = await fitPromptToQuota(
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
      if (isQuotaError(err) && args.shrinkPrompt) {
        const shorter = args.shrinkPrompt(fitted.ratio * 0.5);
        if (shorter.length < fitted.prompt.length) {
          return await session.prompt(shorter, {
            responseConstraint: args.schema,
            signal: args.signal,
          });
        }
      }
      throw err;
    }
  } finally {
    session.destroy();
  }
}
