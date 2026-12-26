import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportError } from '$lib/import/gemini-http';
import {
  MAX_IMPORT_IMAGES,
  prepareImageBlobsForPromptApi,
  prepareImagesForGemini,
} from '$lib/import/input';

describe('prepareImageBlobsForPromptApi & shared downscaling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('downscales images sequentially via createImageBitmap + OffscreenCanvas, preserves lossless PNG for text scans, and releases GPU/canvas memory', async () => {
    const closeSpy = vi.fn();
    const drawImageSpy = vi.fn();
    const convertToBlobSpy = vi
      .fn()
      .mockImplementation(async (opts?: { type?: string }) => {
        return new Blob([new Uint8Array([1, 2, 3, 4])], {
          type: opts?.type ?? 'image/jpeg',
        });
      });
    const createdCanvases: Array<{ width: number; height: number }> = [];

    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({
        width: 3200,
        height: 1600,
        close: closeSpy,
      }),
    );

    class MockOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        createdCanvases.push(this);
      }
      getContext() {
        return { drawImage: drawImageSpy };
      }
      convertToBlob = convertToBlobSpy;
    }
    vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);

    const pngBlob = new Blob([new Uint8Array(64)], { type: 'image/png' });
    const jpgBlob = new Blob([new Uint8Array(64)], { type: 'image/jpeg' });
    const blobs = await prepareImageBlobsForPromptApi([pngBlob, jpgBlob]);

    expect(blobs).toHaveLength(2);
    expect(blobs[0].type).toBe('image/png');
    expect(blobs[1].type).toBe('image/jpeg');
    expect(blobs[0].size).toBe(4);
    expect(drawImageSpy).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      1280,
      640,
    );
    expect(convertToBlobSpy).toHaveBeenNthCalledWith(1, { type: 'image/png' });
    expect(convertToBlobSpy).toHaveBeenNthCalledWith(2, {
      type: 'image/jpeg',
      quality: 0.9,
    });
    expect(closeSpy).toHaveBeenCalledTimes(2);
    expect(createdCanvases[0].width).toBe(0);
    expect(createdCanvases[0].height).toBe(0);
  });

  it('falls back to original blob for browser-decodable raster types <= 4MB when createImageBitmap throws', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValue(new Error('decode unavailable')),
    );

    const png = new Blob([new Uint8Array([10, 20, 30])], { type: 'image/png' });
    const blobs = await prepareImageBlobsForPromptApi([png]);
    expect(blobs).toHaveLength(1);
    expect(blobs[0]).toBe(png);
  });

  it('rejects unresized HEIC with ImportError(unsupported_image) for Prompt API while keeping HEIC fallback for Gemini', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValue(new Error('heic unsupported')),
    );

    const heic = new Blob([new Uint8Array([7, 8, 9])], { type: 'image/heic' });

    await expect(prepareImageBlobsForPromptApi([heic])).rejects.toMatchObject({
      name: 'ImportError',
      code: 'unsupported_image',
    });

    const geminiImages = await prepareImagesForGemini([heic]);
    expect(geminiImages).toHaveLength(1);
    expect(geminiImages[0].mimeType).toBe('image/heic');
    expect(geminiImages[0].byteLength).toBe(3);
  });

  it('caps image count at MAX_IMPORT_IMAGES and throws ImportError(quota_exceeded) on oversized payloads', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValue(new Error('decode unavailable')),
    );

    const smallFiles = Array.from({ length: MAX_IMPORT_IMAGES + 2 }, () => {
      return new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' });
    });
    const capped = await prepareImageBlobsForPromptApi(smallFiles);
    expect(capped).toHaveLength(MAX_IMPORT_IMAGES);

    const over4Mb = new Blob([new Uint8Array(4 * 1024 * 1024 + 1)], {
      type: 'image/jpeg',
    });
    await expect(
      prepareImageBlobsForPromptApi([over4Mb]),
    ).rejects.toBeInstanceOf(ImportError);
    await expect(prepareImageBlobsForPromptApi([over4Mb])).rejects.toMatchObject(
      { code: 'quota_exceeded' },
    );

    const chunk3_5Mb = new Blob([new Uint8Array(3.5 * 1024 * 1024)], {
      type: 'image/jpeg',
    });
    await expect(
      prepareImageBlobsForPromptApi([
        chunk3_5Mb,
        chunk3_5Mb,
        chunk3_5Mb,
        chunk3_5Mb,
        chunk3_5Mb,
      ]),
    ).rejects.toMatchObject({ code: 'quota_exceeded' });
  });
});
