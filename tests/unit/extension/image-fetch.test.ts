import { describe, expect, it, vi } from 'vitest';
import type { ImageRecord } from '$lib/types';
import {
  fetchDishImage,
  MAX_IMAGE_BYTES,
} from '../../../apps/extension/src/scrape/image-fetch';

function makeStreamResponse(
  chunks: Uint8Array[],
  contentType: string,
  status = 200,
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'content-type': contentType },
  });
}

describe('fetchDishImage', () => {
  it('uses credentials: omit, accepts raster images, and delegates to compress', async () => {
    const fakeRecord: ImageRecord = {
      hash: 'abc123',
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      mimeType: 'image/webp',
      width: 640,
      height: 480,
      byteLength: 3,
    };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      makeStreamResponse([new Uint8Array([0xff, 0xd8, 0xff])], 'image/jpeg'),
    );
    const compress = vi.fn(async () => fakeRecord);

    const result = await fetchDishImage('https://example.com/dish.jpg', {
      fetchImpl,
      compress,
    });

    expect(result).toEqual(fakeRecord);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0];
    expect(init?.credentials).toBe('omit');
    expect(compress).toHaveBeenCalledTimes(1);
  });

  it('rejects SVG and non-image MIME types', async () => {
    const fetchSvg = vi.fn<typeof fetch>().mockResolvedValue(
      makeStreamResponse(
        [new TextEncoder().encode('<svg></svg>')],
        'image/svg+xml',
      ),
    );
    await expect(
      fetchDishImage('https://example.com/x.svg', { fetchImpl: fetchSvg }),
    ).rejects.toThrow(/unsupported image type/i);

    const fetchHtml = vi.fn<typeof fetch>().mockResolvedValue(
      makeStreamResponse(
        [new TextEncoder().encode('<html>403</html>')],
        'text/html; charset=utf-8',
      ),
    );
    await expect(
      fetchDishImage('https://example.com/x.jpg', { fetchImpl: fetchHtml }),
    ).rejects.toThrow(/unsupported image type/i);
  });

  it('enforces the streaming byte cap even when Content-Length is absent', async () => {
    const bigChunk = new Uint8Array(Math.floor(MAX_IMAGE_BYTES / 2) + 1024);
    const fetchBig = vi.fn<typeof fetch>().mockResolvedValue(
      makeStreamResponse([bigChunk, bigChunk], 'image/png'),
    );

    await expect(
      fetchDishImage('https://example.com/huge.png', { fetchImpl: fetchBig }),
    ).rejects.toThrow(/too large/i);
  });

  it('rejects non-http(s) image URLs before fetching', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(
      fetchDishImage('file:///etc/passwd', { fetchImpl }),
    ).rejects.toThrow(/unsupported/i);
    await expect(
      fetchDishImage('javascript:alert(1)', { fetchImpl }),
    ).rejects.toThrow(/unsupported/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
