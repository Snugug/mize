/**
 * Import input classification (public URL vs raw text) and sequential,
 * iOS-safe image downscaling + base64 encoding for Gemini multimodal payloads.
 */
import { bytesToBase64 } from '$lib/sync/secret';

export const MAX_IMPORT_IMAGES = 6;
export const MAX_IMAGE_EDGE = 1600;
const JPEG_QUALITY = 0.82;
const MAX_FALLBACK_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024;

const SUPPORTED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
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

async function downscaleSingleImage(file: Blob): Promise<EncodedInlineImage> {
  let bitmap: ImageBitmap | undefined;
  let canvas: OffscreenCanvas | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(
      1,
      MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height),
    );
    canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const jpeg = await canvas.convertToBlob({
        type: 'image/jpeg',
        quality: JPEG_QUALITY,
      });
      const bytes = new Uint8Array(await jpeg.arrayBuffer());
      return {
        mimeType: 'image/jpeg',
        data: bytesToBase64(bytes),
        byteLength: bytes.byteLength,
      };
    }
  } catch {
    // Fall through for browser-undecodable formats Gemini supports natively (e.g. HEIC on desktop Chrome)
  } finally {
    bitmap?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  const mime = (file.type || '').toLowerCase();
  if (!SUPPORTED_IMAGE_MIMES.has(mime)) {
    throw new Error(
      'Unsupported image format. Use JPEG, PNG, WebP, or HEIC photos.',
    );
  }
  if (file.size > MAX_FALLBACK_IMAGE_BYTES) {
    throw new Error(
      'An attached image is too large to process (max 4 MB when resizing is unavailable).',
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    mimeType: mime,
    data: bytesToBase64(bytes),
    byteLength: bytes.byteLength,
  };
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
    const item = await downscaleSingleImage(file);
    totalBytes += item.byteLength;
    if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
      throw new Error(
        'Combined photo size is too large. Try importing fewer photos at once.',
      );
    }
    encoded.push(item);
  }

  return encoded;
}
