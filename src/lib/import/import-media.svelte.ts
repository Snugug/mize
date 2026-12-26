/**
 * Reactive Svelte 5 store managing Scan recipe page previews and optional Dish photo
 * with safe object-URL lifecycle cleanup.
 */
import {
  createPhotoPreviews,
  MAX_IMPORT_IMAGES,
  type PhotoPreview,
} from './input';

export class ImportMediaStore {
  scanPages = $state<PhotoPreview[]>([]);
  dishPhoto = $state<PhotoPreview | null>(null);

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

  setDishPhoto(file: File): string | undefined {
    if (!file.type.startsWith('image/')) {
      return 'Only image files can be attached.';
    }
    if (this.dishPhoto) URL.revokeObjectURL(this.dishPhoto.url);
    this.dishPhoto = {
      id: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
    };
    return undefined;
  }

  clearDishPhoto(): void {
    if (this.dishPhoto) URL.revokeObjectURL(this.dishPhoto.url);
    this.dishPhoto = null;
  }

  revokeAll(): void {
    for (const p of this.scanPages) URL.revokeObjectURL(p.url);
    this.scanPages = [];
    this.clearDishPhoto();
  }
}
