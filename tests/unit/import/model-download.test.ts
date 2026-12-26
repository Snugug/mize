import { afterEach, describe, expect, it, vi } from 'vitest';
import { destroyCachedPromptSessions } from '$lib/ai/prompt-api';
import { ModelDownloadStore } from '$lib/import/model-download.svelte';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('ModelDownloadStore', () => {
  const originalLM = globalThis.LanguageModel;

  afterEach(() => {
    destroyCachedPromptSessions();
    globalThis.LanguageModel = originalLM;
  });

  it('calls create() synchronously, streams progress, refreshes both modalities, and invokes onReady', async () => {
    let syncCalled = false;
    const destroy = vi.fn();
    let monitorRef: EventTarget | undefined;
    const gate = deferred<LanguageModelSession>();

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockImplementation((opts) => {
        syncCalled = true;
        monitorRef = new EventTarget();
        opts?.monitor?.(monitorRef as LanguageModelCreateMonitor);
        return gate.promise;
      }),
    };

    const store = new ModelDownloadStore();
    store.setAvailability('downloadable', 'downloadable');

    const onReady = vi.fn();
    const run = store.startDownload('multimodal', onReady);
    expect(syncCalled).toBe(true);
    expect(store.downloadingModality).toBe('multimodal');
    expect(store.isDownloading('multimodal')).toBe(true);
    expect(store.isDownloading('text')).toBe(false);

    const ev = new Event('downloadprogress');
    Object.assign(ev, { loaded: 0.45, total: 1 });
    monitorRef!.dispatchEvent(ev);
    expect(store.downloadProgress).toBe(0.45);

    gate.resolve({ prompt: vi.fn(), destroy });
    await run;

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(store.downloadingModality).toBeNull();
    expect(store.downloadProgress).toBeNull();
    expect(store.textAvailability).toBe('available');
    expect(store.scanAvailability).toBe('available');
    expect(onReady).toHaveBeenCalledWith('multimodal');
  });

  it('blocks concurrent cross-modality downloads while any download is active', async () => {
    const gate = deferred<LanguageModelSession>();
    const create = vi.fn().mockReturnValue(gate.promise);
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    const store = new ModelDownloadStore();
    store.setAvailability('downloadable', 'downloadable');

    const first = store.startDownload('multimodal');
    const second = store.startDownload('text');
    expect(create).toHaveBeenCalledTimes(1);

    gate.resolve({ prompt: vi.fn(), destroy: vi.fn() });
    await Promise.all([first, second]);
    expect(store.downloadingModality).toBeNull();
  });

  it('surfaces device-agnostic NotAllowedError copy matching availability and concise error on other failures', async () => {
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('downloadable'),
      create: vi
        .fn()
        .mockRejectedValue(new DOMException('Need gesture', 'NotAllowedError')),
    };

    const store = new ModelDownloadStore();
    store.setAvailability('downloadable', 'downloading');

    await store.startDownload('text');
    expect(store.downloadErrorWasNotAllowed).toBe(true);
    expect(store.downloadError).toBe('Select Download model to start.');

    await store.startDownload('multimodal');
    expect(store.downloadErrorWasNotAllowed).toBe(true);
    expect(store.downloadError).toBe('Select Resume download to continue.');

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('downloadable'),
      create: vi.fn().mockRejectedValue(new Error('disk full')),
    };
    await store.startDownload('text');
    expect(store.downloadErrorWasNotAllowed).toBe(false);
    expect(store.downloadError).toBe('Could not download AI model.');

    store.clearError();
    expect(store.downloadError).toBe('');
    expect(store.downloadErrorWasNotAllowed).toBe(false);
  });

  it('does not deadlock downloadingModality when resetTransient() runs mid-download (close/reopen)', async () => {
    const gate = deferred<LanguageModelSession>();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockReturnValue(gate.promise),
    };

    const store = new ModelDownloadStore();
    store.setAvailability('downloadable', 'downloadable');

    const run = store.startDownload('text');
    expect(store.downloadingModality).toBe('text');

    // Simulate closing and reopening the dialog mid-download
    store.resetTransient();
    expect(store.statusAnnouncement).toBe('');

    gate.resolve({ prompt: vi.fn(), destroy: vi.fn() });
    await run;

    expect(store.downloadingModality).toBeNull();
    expect(store.textAvailability).toBe('available');
  });
});
