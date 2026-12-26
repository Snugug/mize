import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkPromptApiAvailability,
  destroyCachedPromptSessions,
  downloadPromptModel,
  isNotAllowedError,
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiUnavailableError,
  runStructuredPrompt,
  runTextPrompt,
  warmPromptSession,
} from '$lib/ai/prompt-api';

const SIMPLE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('shared shipped Chrome 148+ Prompt API runtime', () => {
  const originalLM = globalThis.LanguageModel;

  afterEach(() => {
    destroyCachedPromptSessions();
    globalThis.LanguageModel = originalLM;
  });

  it('checks all 5 availability states with exact expectedInputs/expectedOutputs for text and multimodal', async () => {
    globalThis.LanguageModel = undefined;
    expect(await checkPromptApiAvailability('text')).toBe('unsupported');
    expect(await checkPromptApiAvailability('multimodal')).toBe('unsupported');

    for (const status of [
      'available',
      'downloadable',
      'downloading',
      'unavailable',
    ] as const) {
      const availability = vi.fn().mockResolvedValue(status);
      globalThis.LanguageModel = { availability, create: vi.fn() };

      expect(await checkPromptApiAvailability('text')).toBe(status);
      expect(availability).toHaveBeenLastCalledWith({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      });

      expect(await checkPromptApiAvailability('multimodal')).toBe(status);
      expect(availability).toHaveBeenLastCalledWith({
        expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      });
    }
  });

  it('uses strictly shipped Chrome 148+ API: never calls params(), passes temperature/topK/signal to create(), or reads legacy quota APIs', async () => {
    const destroy = vi.fn();
    const prompt = vi.fn().mockResolvedValue('{"ok":true}');
    const legacyMeasure = vi.fn();
    const create = vi.fn().mockResolvedValue({
      inputQuota: 500,
      inputUsage: 499,
      measureInputUsage: legacyMeasure,
      prompt,
      destroy,
    });
    const params = vi.fn();

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
      ...({ params } as Record<string, unknown>),
    };

    const ac = new AbortController();
    const out = await runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'System',
      userPrompt: 'Hello recipe',
      schema: SIMPLE_SCHEMA,
      signal: ac.signal,
    });

    expect(out).toBe('{"ok":true}');
    expect(params).not.toHaveBeenCalled();
    expect(legacyMeasure).not.toHaveBeenCalled();

    const createOpts = create.mock.calls[0][0] as Record<string, unknown>;
    expect(createOpts).toEqual(
      expect.objectContaining({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
        initialPrompts: [{ role: 'system', content: 'System' }],
      }),
    );
    expect('temperature' in createOpts).toBe(false);
    expect('topK' in createOpts).toBe(false);
    expect('signal' in createOpts).toBe(false);

    expect(prompt).toHaveBeenCalledWith('Hello recipe', {
      responseConstraint: SIMPLE_SCHEMA,
      omitResponseConstraintInput: true,
      signal: expect.any(AbortSignal),
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('calls create() synchronously on first tick in downloadPromptModel, normalizes progress, and preserves NotAllowedError', async () => {
    let createCalledSynchronously = false;
    const destroy = vi.fn();
    const progress: number[] = [];

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('downloadable'),
      create: vi.fn().mockImplementation((opts) => {
        createCalledSynchronously = true;
        return Promise.resolve().then(() => {
          const monitor = new EventTarget();
          opts?.monitor?.(monitor as LanguageModelCreateMonitor);

          const emit = (loaded: number, total?: number) => {
            const ev = new Event('downloadprogress');
            Object.assign(ev, total !== undefined ? { loaded, total } : { loaded });
            monitor.dispatchEvent(ev);
          };

          emit(0.25);
          emit(50, 100);
          emit(Number.NaN, 1);
          emit(1, 1);
          return { prompt: vi.fn(), destroy };
        });
      }),
    };

    const dlPromise = downloadPromptModel('multimodal', {
      onProgress: (fraction) => progress.push(fraction),
    });
    expect(createCalledSynchronously).toBe(true);
    await dlPromise;

    expect(progress).toEqual([0.25, 0.5, 1]);
    expect(destroy).toHaveBeenCalledTimes(1);

    const notAllowed = new DOMException('Gesture required', 'NotAllowedError');
    expect(isNotAllowedError(notAllowed)).toBe(true);
    expect(isNotAllowedError(new Error('other'))).toBe(false);

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('downloadable'),
      create: vi.fn().mockRejectedValue(notAllowed),
    };
    await expect(downloadPromptModel('text')).rejects.toThrow(/Gesture required/);
  });

  it('throws PromptApiModelNotReadyError when requireAvailable is true and model is not available', async () => {
    const create = vi.fn();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('downloadable'),
      create,
    };

    await expect(
      runStructuredPrompt({
        modality: 'text',
        systemPrompt: 'Sys',
        userPrompt: 'Recipe',
        schema: SIMPLE_SCHEMA,
        requireAvailable: true,
      }),
    ).rejects.toBeInstanceOf(PromptApiModelNotReadyError);
    expect(create).not.toHaveBeenCalled();

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('unavailable'),
      create,
    };
    await expect(
      runStructuredPrompt({
        modality: 'text',
        systemPrompt: 'Sys',
        userPrompt: 'Recipe',
        schema: SIMPLE_SCHEMA,
        requireAvailable: true,
      }),
    ).rejects.toBeInstanceOf(PromptApiUnavailableError);
  });

  it('deduplicates concurrent warmPromptSession + runStructuredPrompt and cleans up stale sessions after destroyCachedPromptSessions', async () => {
    const gate = deferred<LanguageModelSession>();
    const baseDestroy = vi.fn();
    const cloneDestroys: ReturnType<typeof vi.fn>[] = [];
    const create = vi.fn().mockReturnValue(gate.promise);

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    const warmPromise = warmPromptSession('text', 'Shared system');
    const runPromise = runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'Shared system',
      userPrompt: 'Pasta',
      schema: SIMPLE_SCHEMA,
    });

    // Wait a microtask so both enter create/pending path
    await Promise.resolve();
    await Promise.resolve();
    expect(create).toHaveBeenCalledTimes(1);

    gate.resolve({
      prompt: vi.fn(),
      clone: vi.fn().mockImplementation(async () => {
        const d = vi.fn();
        cloneDestroys.push(d);
        return { prompt: vi.fn().mockResolvedValue('{"ok":true}'), destroy: d };
      }),
      destroy: baseDestroy,
    });

    await warmPromise;
    expect(await runPromise).toBe('{"ok":true}');
    expect(create).toHaveBeenCalledTimes(1);
    expect(cloneDestroys).toHaveLength(1);
    expect(cloneDestroys[0]).toHaveBeenCalledTimes(1);
    expect(baseDestroy).not.toHaveBeenCalled();

    // Test stale in-flight warm destroyed on destroyCachedPromptSessions()
    destroyCachedPromptSessions();
    expect(baseDestroy).toHaveBeenCalledTimes(1);

    const lateGate = deferred<LanguageModelSession>();
    const zombieDestroy = vi.fn();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockReturnValue(lateGate.promise),
    };

    const lateWarm = warmPromptSession('multimodal', 'Late system');
    await Promise.resolve();
    await Promise.resolve();
    destroyCachedPromptSessions();

    lateGate.resolve({
      prompt: vi.fn(),
      clone: vi.fn(),
      destroy: zombieDestroy,
    });
    await lateWarm;
    expect(zombieDestroy).toHaveBeenCalledTimes(1);
  });

  it('handles non-cloneable sessions concurrently without use-after-destroy or double-destroy', async () => {
    const warmGate = deferred<LanguageModelSession>();
    const warmSessionDestroy = vi.fn();
    const taskSessionDestroy = vi.fn();

    const create = vi
      .fn()
      .mockReturnValueOnce(warmGate.promise)
      .mockResolvedValueOnce({
        prompt: vi.fn().mockResolvedValue('{"ok":true}'),
        destroy: taskSessionDestroy,
      });

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    const warmPromise = warmPromptSession('text', 'NoClone');
    const runPromise = runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'NoClone',
      userPrompt: 'Bread',
      schema: SIMPLE_SCHEMA,
    });

    await Promise.resolve();
    await Promise.resolve();

    warmGate.resolve({
      prompt: vi.fn(),
      destroy: warmSessionDestroy,
    });

    await warmPromise;
    expect(await runPromise).toBe('{"ok":true}');
    expect(warmSessionDestroy).toHaveBeenCalledTimes(1);
    expect(taskSessionDestroy).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('recovers cleanly when clone() throws by destroying and replacing cached base session', async () => {
    const brokenBaseDestroy = vi.fn();
    const healthyBaseDestroy = vi.fn();
    const healthyCloneDestroy = vi.fn();

    const create = vi
      .fn()
      .mockResolvedValueOnce({
        prompt: vi.fn(),
        clone: vi.fn().mockRejectedValue(new Error('clone failed')),
        destroy: brokenBaseDestroy,
      })
      .mockResolvedValueOnce({
        prompt: vi.fn(),
        clone: vi.fn().mockResolvedValue({
          prompt: vi.fn().mockResolvedValue('{"ok":true}'),
          destroy: healthyCloneDestroy,
        }),
        destroy: healthyBaseDestroy,
      });

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    const out = await runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'Recover',
      userPrompt: 'Soup',
      schema: SIMPLE_SCHEMA,
    });

    expect(out).toBe('{"ok":true}');
    expect(brokenBaseDestroy).toHaveBeenCalledTimes(1);
    expect(healthyCloneDestroy).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('fits text prompts to finite contextWindow, handles small and Infinity windows, and rejects oversized multimodal prompts', async () => {
    // 1. Small finite window + shrink + retry on QuotaExceededError
    const destroy1 = vi.fn();
    const quotaErr = new DOMException('Too large', 'QuotaExceededError');
    const prompt1 = vi
      .fn()
      .mockRejectedValueOnce(quotaErr)
      .mockResolvedValueOnce('{"ok":true}');
    const measure1 = vi
      .fn()
      .mockResolvedValueOnce(900)
      .mockResolvedValueOnce(200);

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 1000,
        contextUsage: 400,
        measureContextUsage: measure1,
        prompt: prompt1,
        destroy: destroy1,
      }),
    };

    const res = await runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'Sys',
      userPrompt: 'a'.repeat(1000),
      schema: SIMPLE_SCHEMA,
      shrinkPrompt: (ratio) => 'a'.repeat(Math.max(10, Math.floor(1000 * ratio))),
    });
    expect(res).toBe('{"ok":true}');
    expect(prompt1).toHaveBeenCalledTimes(2);
    expect(prompt1.mock.calls[1][0].length).toBeLessThan(
      prompt1.mock.calls[0][0].length,
    );
    expect(destroy1).toHaveBeenCalledTimes(1);

    // 2. Infinity contextWindow skips measureContextUsage safely
    const destroy2 = vi.fn();
    const measure2 = vi.fn();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: Number.POSITIVE_INFINITY,
        contextUsage: 0,
        measureContextUsage: measure2,
        prompt: vi.fn().mockResolvedValue('{"ok":true}'),
        destroy: destroy2,
      }),
    };
    await runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'Inf',
      userPrompt: 'Short',
      schema: SIMPLE_SCHEMA,
      shrinkPrompt: () => 'Short',
    });
    expect(measure2).not.toHaveBeenCalled();
    expect(destroy2).toHaveBeenCalledTimes(1);

    // 3. Multimodal pre-check rejects oversized prompt immediately before calling prompt()
    const destroy3 = vi.fn();
    const prompt3 = vi.fn();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 4096,
        contextUsage: 500,
        measureContextUsage: vi.fn().mockResolvedValue(3500),
        prompt: prompt3,
        destroy: destroy3,
      }),
    };
    await expect(
      runStructuredPrompt({
        modality: 'multimodal',
        systemPrompt: 'Scan',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', value: 'Extract' },
              { type: 'image', value: new Blob(['img'], { type: 'image/jpeg' }) },
            ],
          },
        ],
        schema: SIMPLE_SCHEMA,
      }),
    ).rejects.toBeInstanceOf(PromptApiQuotaError);
    expect(prompt3).not.toHaveBeenCalled();
    expect(destroy3).toHaveBeenCalledTimes(1);
  });

  it('propagates AbortError and QuotaExceededError from measureContextUsage and always destroys session', async () => {
    const destroyAbort = vi.fn();
    const ac = new AbortController();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 4096,
        contextUsage: 100,
        measureContextUsage: vi
          .fn()
          .mockRejectedValue(new DOMException('Aborted', 'AbortError')),
        prompt: vi.fn(),
        destroy: destroyAbort,
      }),
    };

    await expect(
      runStructuredPrompt({
        modality: 'text',
        systemPrompt: 'Abort',
        userPrompt: 'Hello',
        schema: SIMPLE_SCHEMA,
        signal: ac.signal,
        shrinkPrompt: () => 'Hi',
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(destroyAbort).toHaveBeenCalledTimes(1);

    const destroyQuota = vi.fn();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 4096,
        contextUsage: 100,
        measureContextUsage: vi
          .fn()
          .mockRejectedValue(new DOMException('Quota', 'QuotaExceededError')),
        prompt: vi.fn(),
        destroy: destroyQuota,
      }),
    };
    await expect(
      runStructuredPrompt({
        modality: 'multimodal',
        systemPrompt: 'Quota',
        messages: [{ role: 'user', content: [{ type: 'text', value: 'x' }] }],
        schema: SIMPLE_SCHEMA,
      }),
    ).rejects.toBeInstanceOf(PromptApiQuotaError);
    expect(destroyQuota).toHaveBeenCalledTimes(1);
  });

  it('does not retry create() or leak a cached base session when aborted + invalidated mid-create', async () => {
    const gate = deferred<LanguageModelSession>();
    const firstDestroy = vi.fn();
    const secondDestroy = vi.fn();
    const create = vi
      .fn()
      .mockReturnValueOnce(gate.promise)
      .mockResolvedValueOnce({
        prompt: vi.fn(),
        clone: vi.fn().mockResolvedValue({
          prompt: vi.fn().mockResolvedValue('{"ok":true}'),
          destroy: vi.fn(),
        }),
        destroy: secondDestroy,
      });

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    const ac = new AbortController();
    const runPromise = runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'AbortMidCreate',
      userPrompt: 'Bread',
      schema: SIMPLE_SCHEMA,
      signal: ac.signal,
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(create).toHaveBeenCalledTimes(1);

    // Simulate dialog close (abort + destroyCachedPromptSessions) while lm.create() is pending
    ac.abort();
    destroyCachedPromptSessions();

    gate.resolve({
      prompt: vi.fn(),
      clone: vi.fn(),
      destroy: firstDestroy,
    });

    await expect(runPromise).rejects.toMatchObject({ name: 'AbortError' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(firstDestroy).toHaveBeenCalledTimes(1);
    expect(secondDestroy).not.toHaveBeenCalled();

    // Also verify aborting while awaiting a pending warmPromptSession does not spawn a second create()
    const warmGate = deferred<LanguageModelSession>();
    const warmDestroy = vi.fn();
    const create2 = vi.fn().mockReturnValue(warmGate.promise);
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: create2,
    };

    const ac2 = new AbortController();
    const warmPromise = warmPromptSession('multimodal', 'WarmAbort');
    const run2 = runStructuredPrompt({
      modality: 'multimodal',
      systemPrompt: 'WarmAbort',
      messages: [{ role: 'user', content: [{ type: 'text', value: 'hi' }] }],
      schema: SIMPLE_SCHEMA,
      signal: ac2.signal,
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(create2).toHaveBeenCalledTimes(1);

    ac2.abort();
    destroyCachedPromptSessions();
    warmGate.resolve({
      prompt: vi.fn(),
      clone: vi.fn(),
      destroy: warmDestroy,
    });

    await warmPromise;
    await expect(run2).rejects.toMatchObject({ name: 'AbortError' });
    expect(create2).toHaveBeenCalledTimes(1);
    expect(warmDestroy).toHaveBeenCalledTimes(1);
  });

  it('destroys a newly cloned session if aborted while base.clone() is pending', async () => {
    const cloneGate = deferred<LanguageModelSession>();
    const clonedDestroy = vi.fn();
    const baseDestroy = vi.fn();

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn(),
        clone: vi.fn().mockReturnValue(cloneGate.promise),
        destroy: baseDestroy,
      }),
    };

    await warmPromptSession('text', 'AbortDuringClone');

    const ac = new AbortController();
    const run = runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'AbortDuringClone',
      userPrompt: 'Bread',
      schema: SIMPLE_SCHEMA,
      signal: ac.signal,
    });

    await Promise.resolve();
    await Promise.resolve();
    ac.abort();
    cloneGate.resolve({
      prompt: vi.fn(),
      destroy: clonedDestroy,
    });

    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(clonedDestroy).toHaveBeenCalledTimes(1);
  });

  it('uses promptStreaming(), aborts repetition loops immediately, and supports unconstrained runTextPrompt()', async () => {
    // 1. Streaming concatenation + omitResponseConstraintInput
    const streamDestroy = vi.fn();
    const promptStreaming = vi.fn().mockImplementation(async function* () {
      yield '{"ok":';
      yield 'true}';
    });
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn(),
        promptStreaming,
        destroy: streamDestroy,
      }),
    };

    const out = await runStructuredPrompt({
      modality: 'text',
      systemPrompt: 'StreamSys',
      userPrompt: 'Hello',
      schema: SIMPLE_SCHEMA,
    });
    expect(out).toBe('{"ok":true}');
    expect(promptStreaming).toHaveBeenCalledWith('Hello', {
      responseConstraint: SIMPLE_SCHEMA,
      omitResponseConstraintInput: true,
      signal: expect.any(AbortSignal),
    });
    expect(streamDestroy).toHaveBeenCalledTimes(1);

    // 2. Repetition loop aborts mid-stream and destroys session
    const loopDestroy = vi.fn();
    let abortedByGuard = false;
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn(),
        promptStreaming: (
          _input: unknown,
          opts?: LanguageModelPromptOptions,
        ) => {
          opts?.signal?.addEventListener('abort', () => {
            abortedByGuard = true;
          });
          return (async function* () {
            yield '{"line":"';
            for (let i = 0; i < 20; i++) {
              yield 'stir constantly until smooth, ';
            }
          })();
        },
        destroy: loopDestroy,
      }),
    };

    await expect(
      runStructuredPrompt({
        modality: 'text',
        systemPrompt: 'LoopSys',
        userPrompt: 'Loop',
        schema: SIMPLE_SCHEMA,
      }),
    ).rejects.toThrow(/repetition|invalid/i);
    expect(abortedByGuard).toBe(true);
    expect(loopDestroy).toHaveBeenCalledTimes(1);

    // 3. Unconstrained multimodal runTextPrompt omits responseConstraint completely
    const ocrDestroy = vi.fn();
    const ocrStream = vi.fn().mockImplementation(async function* () {
      yield 'Lobster Consomme\n';
      yield '1/4 cup canola oil';
    });
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn(),
        promptStreaming: ocrStream,
        destroy: ocrDestroy,
      }),
    };

    const ocrText = await runTextPrompt({
      modality: 'multimodal',
      systemPrompt: 'Transcribe text.',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', value: 'Transcribe:' },
            { type: 'image', value: new Blob(['img'], { type: 'image/jpeg' }) },
          ],
        },
      ],
      requireAvailable: true,
    });
    expect(ocrText).toBe('Lobster Consomme\n1/4 cup canola oil');
    const ocrOpts = ocrStream.mock.calls[0][1] as Record<string, unknown>;
    expect('responseConstraint' in ocrOpts).toBe(false);
    expect('omitResponseConstraintInput' in ocrOpts).toBe(false);
    expect(ocrDestroy).toHaveBeenCalledTimes(1);
  });
});
