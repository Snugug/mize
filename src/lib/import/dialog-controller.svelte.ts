/**
 * Stateful Svelte 5 controller for the 4-modality ImportRecipeDialog:
 * File (.mizerecipe), Link (URL), Scan (OCR pages + dish photo), Text (+ dish photo),
 * and Gemini API key management.
 */
import {
  extractRecipeWithGemini,
  ImportError,
  type ImportErrorCode,
} from './gemini';
import {
  classifyTextInput,
  createPhotoPreviews,
  MAX_IMPORT_IMAGES,
  prepareImagesForGemini,
  type PhotoPreview,
} from './input';
import {
  clearApiKey,
  getKeyStatus,
  loadApiKey,
  saveApiKey,
  type KeyStatus,
} from './key-store';
import { mapExtractedToEditorInput } from './mapper';
import type { ImportedRecipeFields } from './schema';
import { parseMizeRecipeFile } from '$lib/recipe/share';
import type { ImageRecord } from '$lib/types';

export type ImportMode = 'file' | 'url' | 'scan' | 'text' | 'key';

export interface ImportedMedia {
  file?: File;
  image?: ImageRecord;
}

export class ImportDialogController {
  mode = $state<ImportMode>('file');
  keyStatus = $state<KeyStatus>('none');
  keyNotice = $state('');
  savingKey = $state(false);
  ready = $state(false);

  urlInput = $state('');
  recipeText = $state('');
  scanPages = $state<PhotoPreview[]>([]);
  dishPhoto = $state<PhotoPreview | null>(null);

  busy = $state(false);
  stageLabel = $state('');
  elapsedSec = $state(0);
  idleNotice = $state('');
  errorMessage = $state('');
  errorCode = $state<ImportErrorCode | undefined>(undefined);

  private activeController: AbortController | null = null;
  private elapsedTimer: ReturnType<typeof setInterval> | null = null;
  private requestSeq = 0;
  private isOpen = false;
  private lastNonKeyMode: Exclude<ImportMode, 'key'> = 'file';

  get statusMessage(): string {
    if (!this.busy) return this.idleNotice;
    return this.elapsedSec >= 3
      ? `${this.stageLabel} (${this.elapsedSec}s)`
      : this.stageLabel;
  }

  private stopTimer(): void {
    if (this.elapsedTimer) {
      clearInterval(this.elapsedTimer);
      this.elapsedTimer = null;
    }
    this.elapsedSec = 0;
  }

  private startTimer(): void {
    this.stopTimer();
    const started = Date.now();
    this.elapsedTimer = setInterval(() => {
      this.elapsedSec = Math.floor((Date.now() - started) / 1000);
    }, 1000);
  }

  abort(): void {
    this.requestSeq += 1;
    this.stopTimer();
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
    this.busy = false;
    this.stageLabel = '';
  }

  revokeAllPhotos(): void {
    for (const p of this.scanPages) URL.revokeObjectURL(p.url);
    this.scanPages = [];
    if (this.dishPhoto) {
      URL.revokeObjectURL(this.dishPhoto.url);
      this.dishPhoto = null;
    }
  }

  destroy(): void {
    this.isOpen = false;
    this.abort();
    this.revokeAllPhotos();
  }

  setMode(next: ImportMode): void {
    if (this.busy) return;
    if (next !== 'key') this.lastNonKeyMode = next;
    this.mode = next;
    this.errorMessage = '';
    this.errorCode = undefined;
    this.idleNotice = '';
    if (next === 'key') this.keyNotice = '';
  }

  syncOpen(open: boolean): void {
    this.isOpen = open;
    if (!open) {
      this.abort();
      return;
    }
    this.ready = false;
    this.errorMessage = '';
    this.errorCode = undefined;
    this.idleNotice = '';
    this.keyNotice = '';
    void getKeyStatus().then((status) => {
      if (!this.isOpen) return;
      this.keyStatus = status;
      const initialMode = status === 'none' ? 'file' : 'url';
      this.mode = initialMode;
      this.lastNonKeyMode = initialMode;
      this.ready = true;
    });
  }

  async saveKey(apiKey: string, rememberOnDevice: boolean): Promise<void> {
    this.savingKey = true;
    try {
      const outcome = await saveApiKey(apiKey, rememberOnDevice);
      this.keyStatus = outcome.status;
      this.keyNotice = '';
      this.errorMessage = '';
      this.errorCode = undefined;
      this.idleNotice = outcome.fallbackNotice ?? '';
      this.mode = this.lastNonKeyMode === 'file' ? 'url' : this.lastNonKeyMode;
    } finally {
      this.savingKey = false;
    }
  }

  async forgetKey(): Promise<void> {
    await clearApiKey();
    this.keyStatus = 'none';
    this.keyNotice = 'API key removed.';
  }

  addScanPages(fileList: FileList | File[]): void {
    const remaining = MAX_IMPORT_IMAGES - this.scanPages.length;
    const { previews, truncated, hadImages } = createPhotoPreviews(
      fileList,
      remaining,
    );
    if (!hadImages) {
      this.errorMessage = 'Only image files can be attached.';
      return;
    }
    this.scanPages = [...this.scanPages, ...previews];
    this.errorMessage = '';
    this.idleNotice = truncated ? `Max ${MAX_IMPORT_IMAGES} pages.` : '';
  }

  removeScanPage(id: string): void {
    const target = this.scanPages.find((p) => p.id === id);
    if (target) URL.revokeObjectURL(target.url);
    this.scanPages = this.scanPages.filter((p) => p.id !== id);
  }

  setDishPhoto(file: File): void {
    if (!file.type.startsWith('image/')) {
      this.errorMessage = 'Only image files can be attached.';
      return;
    }
    if (this.dishPhoto) URL.revokeObjectURL(this.dishPhoto.url);
    this.dishPhoto = {
      id: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
    };
    this.errorMessage = '';
  }

  clearDishPhoto(): void {
    if (this.dishPhoto) URL.revokeObjectURL(this.dishPhoto.url);
    this.dishPhoto = null;
  }

  async importFile(
    file: File,
    onImported: (fields: ImportedRecipeFields, media?: ImportedMedia) => void,
    onClose: () => void,
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.errorMessage = '';
    this.errorCode = undefined;
    try {
      const parsed = await parseMizeRecipeFile(file);
      this.urlInput = '';
      this.recipeText = '';
      this.revokeAllPhotos();
      this.busy = false;
      onImported(
        parsed.fields,
        parsed.image ? { image: parsed.image } : undefined,
      );
      onClose();
    } catch (err) {
      this.errorMessage =
        err instanceof Error ? err.message : 'Could not read recipe file.';
    } finally {
      this.busy = false;
    }
  }

  async runGeminiImport(
    onImported: (fields: ImportedRecipeFields, media?: ImportedMedia) => void,
    onClose: () => void,
    existingEquipment: string[] = [],
  ): Promise<void> {
    const mode = this.mode;
    let url: string | undefined;
    let text: string | undefined;
    let pageFiles: File[] = [];

    if (mode === 'url') {
      const classified = classifyTextInput(this.urlInput);
      if (!classified.url) {
        this.errorMessage = 'Enter a valid recipe URL.';
        return;
      }
      url = classified.url;
    } else if (mode === 'scan') {
      if (this.scanPages.length === 0) {
        this.errorMessage = 'Add at least one recipe page.';
        return;
      }
      pageFiles = this.scanPages.map((p) => p.file);
    } else if (mode === 'text') {
      const trimmed = this.recipeText.trim();
      if (!trimmed) {
        this.errorMessage = 'Paste recipe text.';
        return;
      }
      text = trimmed;
    } else {
      return;
    }

    const apiKey = await loadApiKey();
    if (!apiKey) {
      this.keyStatus = 'none';
      this.keyNotice = 'Saved key could not be unlocked. Paste it again.';
      this.mode = 'key';
      return;
    }

    this.abort();
    const seq = this.requestSeq;
    const controller = new AbortController();
    this.activeController = controller;
    this.busy = true;
    this.errorMessage = '';
    this.errorCode = undefined;
    this.idleNotice = '';
    this.stageLabel =
      pageFiles.length > 0
        ? 'Preparing pages…'
        : url
          ? 'Fetching recipe…'
          : 'Reading recipe…';
    this.startTimer();

    try {
      const encodedImages =
        pageFiles.length > 0 ? await prepareImagesForGemini(pageFiles) : [];
      if (controller.signal.aborted || seq !== this.requestSeq || !this.isOpen) {
        return;
      }
      if (pageFiles.length > 0) this.stageLabel = 'Reading recipe…';

      const extracted = await extractRecipeWithGemini({
        apiKey,
        url,
        text,
        images: encodedImages,
        existingEquipment,
        signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== this.requestSeq || !this.isOpen) {
        return;
      }

      const mapped = mapExtractedToEditorInput(extracted, url ?? '');
      const dishFile =
        (mode === 'scan' || mode === 'text' ? this.dishPhoto?.file : undefined) ??
        (mode === 'scan' && extracted.dishPhotoIndex !== undefined
          ? pageFiles[extracted.dishPhotoIndex]
          : undefined);

      this.urlInput = '';
      this.recipeText = '';
      this.revokeAllPhotos();
      this.stopTimer();
      this.stageLabel = '';
      this.activeController = null;
      this.busy = false;
      onImported(mapped, dishFile ? { file: dishFile } : undefined);
      onClose();
    } catch (err) {
      if (controller.signal.aborted || seq !== this.requestSeq || !this.isOpen) {
        return;
      }
      if (err instanceof ImportError) {
        if (err.code === 'aborted') return;
        this.errorCode = err.code;
        this.errorMessage = err.message;
      } else {
        this.errorCode = undefined;
        this.errorMessage =
          err instanceof Error ? err.message : 'Recipe import failed.';
      }
      this.stageLabel = '';
    } finally {
      if (seq === this.requestSeq) {
        this.stopTimer();
        this.activeController = null;
        this.busy = false;
      }
    }
  }
}
