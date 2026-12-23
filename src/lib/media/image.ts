/**
 * Client-side image resize, WebP/JPEG compression, and SHA-256 content hashing.
 */
import type { ImageRecord } from '$lib/types';

const MAX_EDGE = 1200;
const QUALITY = 0.82;

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: string,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType, QUALITY));
}

/**
 * Resize an uploaded or captured photo to <= 1200px, compress (WebP with JPEG fallback),
 * and return a content-addressed ImageRecord ready for IndexedDB.
 */
export async function compressAndHashImage(file: Blob): Promise<ImageRecord> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(bitmap, 0, 0, width, height);

    let blob = await encodeCanvas(canvas, 'image/webp');
    if (!blob || blob.type !== 'image/webp') {
      blob = await encodeCanvas(canvas, 'image/jpeg');
    }
    if (!blob) throw new Error('Failed to encode image');

    const bytes = await blob.arrayBuffer();
    const hash = await sha256Hex(bytes);

    return {
      hash,
      blob,
      mimeType: blob.type || 'image/jpeg',
      width,
      height,
      byteLength: bytes.byteLength,
    };
  } finally {
    bitmap.close();
  }
}
