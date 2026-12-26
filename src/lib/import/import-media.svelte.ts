/**
 * Reactive Svelte 5 store managing Scan recipe page previews with safe
 * object-URL lifecycle cleanup.
 */
import {
  createPhotoPreviews,
  MAX_IMPORT_IMAGES,
  type PhotoPreview,
} from './input';

export class ImportMediaStore {
  scanPages = $state<PhotoPreview[]>([]);

  addScanPages(fileList: FileList | File[]): {
    error?: string;
    notice?: string;
  } {
    const remaining = MAX_IMPORT_IMAGES - this.scanPages.length;
    const { previews, truncated, hadImages } = createPhotoPreviews(
      fileList,
      remaining,
    );
    if (!hadImages) {
      return { error: 'Only image files can be attached.' };
    }
    this.scanPages = [...this.scanPages, ...previews];
    return { notice: truncated ? `Max ${MAX_IMPORT_IMAGES} pages.` : '' };
  }

  removeScanPage(id: string): void {
    const target = this.scanPages.find((p) => p.id === id);
    if (target) URL.revokeObjectURL(target.url);
    this.scanPages = this.scanPages.filter((p) => p.id !== id);
  }

  revokeAll(): void {
    for (const p of this.scanPages) URL.revokeObjectURL(p.url);
    this.scanPages = [];
  }
}
