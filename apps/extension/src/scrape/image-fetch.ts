/**
 * Safe CORS-free dish image fetcher: raster MIME allowlist, streaming 15 MB cap,
 * `credentials: 'omit'`, and compression/hashing via Mize's `compressAndHashImage`.
 */
import { compressAndHashImage } from '$lib/media/image';
import { isSafePublicHttpUrl } from '$lib/net/safe-url';
import type { ImageRecord } from '$lib/types';

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12_000;

const ALLOWED_RASTER_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

export interface FetchDishImageOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  compress?: (blob: Blob) => Promise<ImageRecord>;
}

function normalizeMime(contentType: string | null): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

async function readBoundedBlob(
  response: Response,
  mime: string,
): Promise<Blob> {
  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength === 0) throw new Error('Empty image response.');
    if (buf.byteLength > MAX_IMAGE_BYTES) {
      throw new Error('Dish image is too large.');
    }
    return new Blob([buf], { type: mime });
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_IMAGE_BYTES) {
        await reader.cancel();
        throw new Error('Dish image is too large.');
      }
      chunks.push(new Uint8Array(value));
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) throw new Error('Empty image response.');
  return new Blob(chunks, { type: mime });
}

export async function fetchDishImage(
  url: string,
  options: FetchDishImageOptions = {},
): Promise<ImageRecord> {
  if (!isSafePublicHttpUrl(url)) {
    throw new Error('Unsupported or non-public dish image URL.');
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const compress = options.compress ?? compressAndHashImage;
  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  const response = await fetchImpl(url, {
    credentials: 'omit',
    signal,
  });

  if (response.url && !isSafePublicHttpUrl(response.url)) {
    throw new Error('Unsupported or non-public dish image redirect URL.');
  }

  if (!response.ok) {
    throw new Error(`Could not load dish image (${response.status}).`);
  }

  const mime = normalizeMime(response.headers.get('content-type'));
  if (!ALLOWED_RASTER_MIMES.has(mime)) {
    throw new Error(`Unsupported image type: ${mime || 'unknown'}.`);
  }

  const blob = await readBoundedBlob(response, mime);
  return compress(blob);
}
