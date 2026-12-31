import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageRecord } from '$lib/types';
import { PhotoLoader } from '../../../apps/extension/src/panel/photo-loader.svelte';

function makeImage(hash: string): ImageRecord {
  return {
    hash,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
    mimeType: 'image/webp',
    width: 600,
    height: 400,
    byteLength: 3,
  };
}

describe('PhotoLoader', () => {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;

  beforeEach(() => {
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:test-${++n}`);
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });

  it('awaits auto-skip retries in ensureReady() when first candidate fails', async () => {
    const imgGood = makeImage('good-hash');
    const loader = new PhotoLoader(async (url) => {
      await new Promise((r) => setTimeout(r, 10));
      if (url.includes('broken')) throw new Error('404');
      return imgGood;
    });

    loader.setCandidates([
      'https://example.com/broken.jpg',
      'https://example.com/good.jpg',
    ]);

    const ready = await loader.ensureReady();
    expect(ready?.hash).toBe('good-hash');
    expect(loader.previewUrl).toMatch(/^blob:test-/);
    expect(loader.candidates).toEqual(['https://example.com/good.jpg']);
    loader.dispose();
  });

  it('skips broken candidate during cycle() without blanking valid remaining photos', async () => {
    const img1 = makeImage('hash-1');
    const img3 = makeImage('hash-3');
    const loader = new PhotoLoader(async (url) => {
      if (url.includes('broken')) throw new Error('404');
      return url.includes('1') ? img1 : img3;
    });

    loader.setCandidates([
      'https://example.com/1.jpg',
      'https://example.com/broken.jpg',
      'https://example.com/3.jpg',
    ]);
    expect((await loader.ensureReady())?.hash).toBe('hash-1');

    loader.cycle(1);
    const next = await loader.ensureReady();
    expect(next?.hash).toBe('hash-3');
    expect(loader.candidates).toEqual([
      'https://example.com/1.jpg',
      'https://example.com/3.jpg',
    ]);
    loader.dispose();
  });

  it('exposes candidate displayUrl immediately and caches compressed photos across flips', async () => {
    const fetcher = vi.fn(async (url: string) =>
      makeImage(url.includes('1') ? 'hash-1' : 'hash-2'),
    );
    const loader = new PhotoLoader(fetcher);

    loader.setCandidates([
      'https://example.com/1.jpg',
      'https://example.com/2.jpg',
    ]);
    expect(loader.displayUrl).toBe('https://example.com/1.jpg');
    expect((await loader.ensureReady())?.hash).toBe('hash-1');
    expect(loader.displayUrl).toMatch(/^blob:test-/);

    loader.cycle(1);
    expect((await loader.ensureReady())?.hash).toBe('hash-2');

    // Flipping back to candidate 0 hits cache with zero extra fetch
    loader.cycle(-1);
    expect(loader.loading).toBe(false);
    expect(loader.record?.hash).toBe('hash-1');
    expect(fetcher).toHaveBeenCalledTimes(2);
    loader.dispose();
  });
});
