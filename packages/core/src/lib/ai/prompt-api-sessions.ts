/**
 * Race-free, leak-free Chrome 148+ Prompt API base-session pool and download monitor.
 * Handles modality I/O configs, opportunistic warming, in-flight create deduplication,
 * non-cloneable session isolation, single-destroy clone failure eviction, and abort/epoch-safe cleanup.
 */

export type PromptModality = 'text' | 'multimodal';

export const MODALITY_IO: Record<PromptModality, LanguageModelAvailabilityOptions> =
  {
    text: {
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    },
    multimodal: {
      expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    },
  };

const cachedBaseSessions = new Map<string, LanguageModelSession>();
const pendingBaseCreates = new Map<string, Promise<LanguageModelSession | null>>();
let cacheEpoch = 0;

export function getLanguageModel(): LanguageModelStatic | undefined {
  return 'LanguageModel' in globalThis && globalThis.LanguageModel
    ? globalThis.LanguageModel
    : undefined;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function normalizeProgress(event: LanguageModelDownloadProgressEvent): number | null {
  if (typeof event.loaded !== 'number' || !Number.isFinite(event.loaded)) {
    return null;
  }
  if (
    typeof event.total === 'number' &&
    Number.isFinite(event.total) &&
    event.total > 1
  ) {
    return clamp01(event.loaded / event.total);
  }
  return clamp01(event.loaded);
}

export function attachDownloadMonitor(
  onProgress?: (fraction: number) => void,
): ((monitor: LanguageModelCreateMonitor) => void) | undefined {
  if (!onProgress) return undefined;
  return (monitor) => {
    monitor.addEventListener('downloadprogress', (event) => {
      const fraction = normalizeProgress(event);
      if (fraction !== null) onProgress(fraction);
    });
  };
}

function cacheKey(modality: PromptModality, systemPrompt: string): string {
  return `${modality}:${systemPrompt}`;
}

function storeBaseSession(key: string, session: LanguageModelSession): void {
  // Keep at most one live cached base session so multiple KV-caches never
  // compete for on-device GPU/NPU/RAM memory across text and multimodal calls.
  for (const [existingKey, existingSession] of cachedBaseSessions.entries()) {
    if (existingKey !== key && existingSession !== session) {
      existingSession.destroy();
      cachedBaseSessions.delete(existingKey);
    }
  }
  const previous = cachedBaseSessions.get(key);
  if (previous && previous !== session) {
    previous.destroy();
  }
  cachedBaseSessions.set(key, session);
}

function throwIfAborted(
  signal?: AbortSignal,
  session?: LanguageModelSession | null,
): void {
  if (signal?.aborted) {
    session?.destroy();
    throw new DOMException('Aborted', 'AbortError');
  }
}

function throwIfInvalidated(
  startEpoch: number,
  session?: LanguageModelSession | null,
): void {
  if (cacheEpoch !== startEpoch) {
    session?.destroy();
    throw new DOMException('Aborted', 'AbortError');
  }
}

export function destroyCachedPromptSessions(): void {
  cacheEpoch += 1;
  for (const session of cachedBaseSessions.values()) {
    session.destroy();
  }
  cachedBaseSessions.clear();
  pendingBaseCreates.clear();
}

interface BaseCreateOutcome {
  cachedBase: LanguageModelSession | null;
  privateSession: LanguageModelSession | null;
  invalidated: boolean;
}

async function createBaseForCache(
  lm: LanguageModelStatic,
  modality: PromptModality,
  systemPrompt: string,
  keepNonCloneableForCaller: boolean,
  onDownloadProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<BaseCreateOutcome> {
  const key = cacheKey(modality, systemPrompt);
  const epoch = cacheEpoch;
  let resolveShared!: (session: LanguageModelSession | null) => void;
  const sharedPromise = new Promise<LanguageModelSession | null>((res) => {
    resolveShared = res;
  });

  if (!onDownloadProgress) {
    pendingBaseCreates.set(key, sharedPromise);
  }

  try {
    const created = await lm.create({
      ...MODALITY_IO[modality],
      initialPrompts: [{ role: 'system', content: systemPrompt }],
      monitor: attachDownloadMonitor(onDownloadProgress),
    });

    if (epoch !== cacheEpoch || signal?.aborted) {
      created.destroy();
      resolveShared(null);
      return { cachedBase: null, privateSession: null, invalidated: true };
    }

    if (typeof created.clone === 'function') {
      storeBaseSession(key, created);
      resolveShared(created);
      return { cachedBase: created, privateSession: null, invalidated: false };
    }

    // Never share a non-cloneable session through pendingBaseCreates.
    resolveShared(null);
    if (keepNonCloneableForCaller) {
      return { cachedBase: null, privateSession: created, invalidated: false };
    }
    created.destroy();
    return { cachedBase: null, privateSession: null, invalidated: false };
  } catch (err) {
    resolveShared(null);
    throw err;
  } finally {
    if (pendingBaseCreates.get(key) === sharedPromise) {
      pendingBaseCreates.delete(key);
    }
  }
}

export async function warmPromptSession(
  modality: PromptModality,
  systemPrompt: string,
): Promise<void> {
  const lm = getLanguageModel();
  if (!lm) return;
  const key = cacheKey(modality, systemPrompt);
  if (cachedBaseSessions.has(key) || pendingBaseCreates.has(key)) return;

  try {
    const availability = await lm.availability(MODALITY_IO[modality]);
    if (availability !== 'available') return;
    if (cachedBaseSessions.has(key) || pendingBaseCreates.has(key)) return;
    await createBaseForCache(lm, modality, systemPrompt, false);
  } catch {
    // Pre-warming is strictly opportunistic.
  }
}

async function tryCloneOrEvict(
  key: string,
  base: LanguageModelSession,
): Promise<LanguageModelSession | null> {
  if (typeof base.clone !== 'function') return null;
  try {
    return await base.clone();
  } catch {
    if (cachedBaseSessions.get(key) === base) {
      cachedBaseSessions.delete(key);
      base.destroy();
    }
    return null;
  }
}

async function acquireFreshSession(
  lm: LanguageModelStatic,
  modality: PromptModality,
  systemPrompt: string,
  onDownloadProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ session: LanguageModelSession | null; invalidated: boolean }> {
  const key = cacheKey(modality, systemPrompt);
  const outcome = await createBaseForCache(
    lm,
    modality,
    systemPrompt,
    true,
    onDownloadProgress,
    signal,
  );
  if (outcome.invalidated) return { session: null, invalidated: true };
  if (outcome.privateSession) {
    return { session: outcome.privateSession, invalidated: false };
  }
  if (outcome.cachedBase) {
    const cloned = await tryCloneOrEvict(key, outcome.cachedBase);
    return { session: cloned, invalidated: false };
  }
  return { session: null, invalidated: false };
}

export async function acquireTaskSession(
  lm: LanguageModelStatic,
  modality: PromptModality,
  systemPrompt: string,
  onDownloadProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<LanguageModelSession> {
  throwIfAborted(signal);
  const startEpoch = cacheEpoch;
  const key = cacheKey(modality, systemPrompt);

  const existing = cachedBaseSessions.get(key);
  if (existing) {
    const cloned = await tryCloneOrEvict(key, existing);
    throwIfAborted(signal, cloned);
    throwIfInvalidated(startEpoch, cloned);
    if (cloned) return cloned;
  }

  if (!onDownloadProgress) {
    const pending = pendingBaseCreates.get(key);
    if (pending) {
      const base = await pending;
      throwIfAborted(signal);
      throwIfInvalidated(startEpoch);
      if (base) {
        const cloned = await tryCloneOrEvict(key, base);
        throwIfAborted(signal, cloned);
        throwIfInvalidated(startEpoch, cloned);
        if (cloned) return cloned;
      }
    }
  }

  throwIfAborted(signal);
  const first = await acquireFreshSession(
    lm,
    modality,
    systemPrompt,
    onDownloadProgress,
    signal,
  );
  throwIfAborted(signal, first.session);
  if (first.invalidated || cacheEpoch !== startEpoch) {
    first.session?.destroy();
    throw new DOMException('Aborted', 'AbortError');
  }
  if (first.session) return first.session;

  // Single recovery attempt if a freshly created base session failed clone()
  const fallback = await acquireFreshSession(
    lm,
    modality,
    systemPrompt,
    onDownloadProgress,
    signal,
  );
  throwIfAborted(signal, fallback.session);
  if (fallback.invalidated || cacheEpoch !== startEpoch) {
    fallback.session?.destroy();
    throw new DOMException('Aborted', 'AbortError');
  }
  if (fallback.session) return fallback.session;

  throw new Error('Could not initialize on-device AI session.');
}
