/**
 * Shared file export/share helper using the Web Share API with automatic
 * `<a download>` fallback when file sharing is unavailable.
 *
 * When calling `navigator.share` with `files`, omit `title`, `text`, and `url`:
 * on iOS Safari / WebKit, `UIActivityViewController` treats those strings as
 * separate share items, causing "Save to Files" (and similar targets) to save
 * a second plain-text file containing that string alongside the exported file.
 */
const DEFAULT_SHARE_MIMES = ['application/json', 'text/plain'] as const;

export type ShareFileOutcome = 'shared' | 'downloaded' | 'cancelled';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pickShareableFile(
  content: string,
  filename: string,
  mimeTypes: readonly string[],
): File | null {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return null;
  }

  for (const mime of mimeTypes) {
    const file = new File([content], filename, { type: mime });
    try {
      if (navigator.canShare({ files: [file] })) {
        return file;
      }
    } catch {
      // Try next MIME type if the platform rejects this one.
    }
  }
  return null;
}

/**
 * Share a generated text/JSON file via Web Share API (files-only payload),
 * falling back to a direct browser download when file sharing is unsupported
 * or fails for reasons other than user cancellation.
 */
export async function shareOrDownloadFile(
  content: string,
  filename: string,
  mimeTypes: readonly string[] = DEFAULT_SHARE_MIMES,
): Promise<ShareFileOutcome> {
  const shareFile = pickShareableFile(content, filename, mimeTypes);
  if (shareFile) {
    try {
      await navigator.share({ files: [shareFile] });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  const fallbackMime = mimeTypes[0] ?? 'application/octet-stream';
  triggerDownload(new Blob([content], { type: fallbackMime }), filename);
  return 'downloaded';
}
