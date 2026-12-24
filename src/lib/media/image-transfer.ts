/**
 * Extract image Files from drag-and-drop DataTransfer, paste ClipboardEvent,
 * or Async Clipboard API (`navigator.clipboard.read()`).
 */

const REMOTE_IMAGE_TIMEOUT_MS = 4000;
const MAX_REMOTE_IMAGE_BYTES = 15 * 1024 * 1024;
const IMG_SRC_RE = /<img[^>]+src=["']([^"']+)["']/i;

function extensionForMime(mime: string): string {
  const sub = mime.split('/')[1]?.split(';')[0]?.toLowerCase() ?? 'png';
  if (sub === 'jpeg') return 'jpg';
  return /^[a-z0-9]+$/.test(sub) ? sub : 'png';
}

function blobToImageFile(blob: Blob, fallbackName = 'pasted-photo'): File {
  const mime = blob.type.startsWith('image/') ? blob.type : 'image/png';
  const ext = extensionForMime(mime);
  return new File([blob], `${fallbackName}.${ext}`, { type: mime });
}

/**
 * Synchronously pull the first image File from a drag/paste DataTransfer.
 */
export function getImageFileFromDataTransfer(
  dt: DataTransfer | null | undefined,
): File | null {
  if (!dt) return null;

  if (dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }

  for (const file of Array.from(dt.files ?? [])) {
    if (file.type.startsWith('image/')) return file;
  }

  return null;
}

/**
 * Return true when a drag event may carry an image file or dragged web image.
 */
export function mayCarryImage(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types ?? []);
  return (
    types.includes('Files') ||
    types.includes('text/uri-list') ||
    types.includes('text/html')
  );
}

function extractImageUrlFromTransfer(dt: DataTransfer): string | null {
  const html = dt.getData('text/html');
  if (html) {
    const match = IMG_SRC_RE.exec(html);
    if (match?.[1]) return match[1].trim();
  }
  const uriList = dt.getData('text/uri-list');
  if (uriList) {
    const first = uriList
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith('#'));
    if (first) return first;
  }
  return null;
}

async function fetchImageUrlAsFile(url: string): Promise<File | null> {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (
    parsed.protocol !== 'data:' &&
    parsed.protocol !== 'http:' &&
    parsed.protocol !== 'https:'
  ) {
    return null;
  }
  if (parsed.protocol === 'data:' && !url.startsWith('data:image/')) {
    return null;
  }

  try {
    const res = await fetch(url, {
      mode: parsed.protocol === 'data:' ? 'same-origin' : 'cors',
      signal: AbortSignal.timeout(REMOTE_IMAGE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (
      !blob.type.startsWith('image/') ||
      blob.size === 0 ||
      blob.size > MAX_REMOTE_IMAGE_BYTES
    ) {
      return null;
    }
    return blobToImageFile(blob, 'dropped-photo');
  } catch {
    return null;
  }
}

/**
 * Resolve an image File from a drop or paste DataTransfer, checking direct image
 * files first and falling back to a dragged/copied image URL when CORS allows it.
 */
export async function resolveImageFromDataTransfer(
  dt: DataTransfer | null | undefined,
): Promise<File | null> {
  const direct = getImageFileFromDataTransfer(dt);
  if (direct) return direct;
  if (!dt) return null;

  const candidateUrl = extractImageUrlFromTransfer(dt);
  if (!candidateUrl) return null;
  return fetchImageUrlAsFile(candidateUrl);
}

/**
 * Read an image File from the OS clipboard via the Async Clipboard API.
 */
export async function readImageFromClipboard(): Promise<
  | { status: 'ok'; file: File }
  | { status: 'empty' }
  | { status: 'denied' }
  | { status: 'unsupported' }
> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.read !== 'function'
  ) {
    return { status: 'unsupported' };
  }

  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((t) => t.startsWith('image/'));
      if (imageType) {
        const blob = await item.getType(imageType);
        if (blob.size > 0) {
          return { status: 'ok', file: blobToImageFile(blob) };
        }
      }
    }
    return { status: 'empty' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') {
      return { status: 'denied' };
    }
    return { status: 'empty' };
  }
}
