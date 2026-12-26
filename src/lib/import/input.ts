/**
 * Import input classification (public URL vs raw text) and sequential,
 * iOS-safe image downscaling for both Gemini multimodal base64 payloads
 * and Chrome Prompt API Blob payloads.
 */
import { bytesToBase64 } from '$lib/sync/secret';
import { ImportError } from './gemini-http';

export const MAX_IMPORT_IMAGES = 6;
export const MAX_IMAGE_EDGE = 1600;
export const MAX_PROMPT_API_IMAGE_EDGE = 1280;
const JPEG_QUALITY = 0.82;
const MAX_FALLBACK_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024;

const BROWSER_RASTER_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const GEMINI_IMAGE_MIMES = new Set([
  ...BROWSER_RASTER_MIMES,
  'image/heic',
  'image/heif',
]);

export interface ClassifiedText {
  url?: string;
  text?: string;
}

export interface EncodedInlineImage {
  mimeType: string;
  data: string;
  byteLength: number;
}

export interface PhotoPreview {
  id: string;
  file: File;
  url: string;
}

interface PreparedImageBlob {
  blob: Blob;
  mimeType: string;
  byteLength: number;
}

export function createPhotoPreviews(
  files: FileList | File[],
  maxCount: number,
): { previews: PhotoPreview[]; truncated: boolean; hadImages: boolean } {
  const images = Array.from(files).filter((f) => f.type.startsWith('image/'));
  const accepted = images.slice(0, Math.max(0, maxCount));
  return {
    previews: accepted.map((file) => ({
      id: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
    })),
    truncated: images.length > accepted.length,
    hadImages: images.length > 0,
  };
}

/**
 * Classify a single text box input as either a public http(s) URL or raw recipe text.
 */
export function classifyTextInput(raw: string): ClassifiedText {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (/\s/.test(trimmed) || !URL.canParse(trimmed)) return { text: trimmed };

  const parsed = new URL(trimmed);
  const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
  const hasPublicHost =
    parsed.hostname.includes('.') &&
    !parsed.hostname.endsWith('.local') &&
    parsed.hostname !== 'localhost';
  return isHttp && hasPublicHost ? { url: parsed.toString() } : { text: trimmed };
}

async function downscaleImageToBlob(
  file: Blob,
  allowUnresizedHeic: boolean,
  maxEdge = MAX_IMAGE_EDGE,
  preservePng = false,
): Promise<PreparedImageBlob> {
  let bitmap: ImageBitmap | undefined;
  let canvas: OffscreenCanvas | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(
      1,
      maxEdge / Math.max(bitmap.width, bitmap.height),
    );
    const isPng = (file.type || '').toLowerCase() === 'image/png';
    if (preservePng && isPng && scale === 1 && file.size <= MAX_FALLBACK_IMAGE_BYTES) {
      return {
        blob: file,
        mimeType: 'image/png',
        byteLength: file.size,
      };
    }
    canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const outMime = preservePng && isPng ? 'image/png' : 'image/jpeg';
      const outBlob =
        outMime === 'image/png'
          ? await canvas.convertToBlob({ type: 'image/png' })
          : await canvas.convertToBlob({
              type: 'image/jpeg',
              quality: preservePng ? 0.9 : JPEG_QUALITY,
            });
      return {
        blob: outBlob,
        mimeType: outMime,
        byteLength: outBlob.size,
      };
    }
  } catch {
    // Fall through to MIME/size validation when browser image decoding is unavailable.
  } finally {
    bitmap?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  const mime = (file.type || '').toLowerCase();
  const allowedMimes = allowUnresizedHeic
    ? GEMINI_IMAGE_MIMES
    : BROWSER_RASTER_MIMES;

  if (!allowedMimes.has(mime)) {
    throw new ImportError(
      'unsupported_image',
      allowUnresizedHeic
        ? 'Unsupported image format. Use JPEG, PNG, WebP, or HEIC photos.'
        : 'Unsupported image format for on-device scan. Use JPEG, PNG, or WebP.',
    );
  }
  if (file.size > MAX_FALLBACK_IMAGE_BYTES) {
    throw new ImportError(
      'quota_exceeded',
      'An attached image is too large to process (max 4 MB when resizing is unavailable).',
    );
  }
  return {
    blob: file,
    mimeType: mime,
    byteLength: file.size,
  };
}

/**
 * Resize images sequentially for Chrome's on-device Prompt API (preserving
 * lossless PNG for crisp text screenshots and high-quality JPEG for photos).
 */
export async function prepareImageBlobsForPromptApi(
  files: readonly Blob[],
): Promise<Blob[]> {
  const capped = files.slice(0, MAX_IMPORT_IMAGES);
  const blobs: Blob[] = [];
  let totalBytes = 0;

  for (const file of capped) {
    const item = await downscaleImageToBlob(
      file,
      false,
      MAX_PROMPT_API_IMAGE_EDGE,
      true,
    );
    totalBytes += item.byteLength;
    if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
      throw new ImportError(
        'quota_exceeded',
        'Combined photo size is too large. Try fewer pages.',
      );
    }
    blobs.push(item.blob);
  }

  return blobs;
}

/**
 * Resize and base64-encode images sequentially to avoid mobile Safari memory spikes.
 */
export async function prepareImagesForGemini(
  files: readonly Blob[],
): Promise<EncodedInlineImage[]> {
  const capped = files.slice(0, MAX_IMPORT_IMAGES);
  const encoded: EncodedInlineImage[] = [];
  let totalBytes = 0;

  for (const file of capped) {
    const item = await downscaleImageToBlob(file, true);
    totalBytes += item.byteLength;
    if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
      throw new ImportError(
        'quota_exceeded',
        'Combined photo size is too large. Try importing fewer photos at once.',
      );
    }
    const bytes = new Uint8Array(await item.blob.arrayBuffer());
    encoded.push({
      mimeType: item.mimeType,
      data: bytesToBase64(bytes),
      byteLength: bytes.byteLength,
    });
  }

  return encoded;
}
