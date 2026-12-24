/**
 * Stateful Svelte 5 controller for ImportRecipeDialog: key status, photo previews,
 * dish photo selection, elapsed timer, AbortController lifecycle, and Gemini import.
 */
import {
  extractRecipeWithGemini,
  ImportError,
  type ImportErrorCode,
} from './gemini';
import {
  classifyTextInput,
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

export class ImportDialogController {
  step = $state<'key' | 'import'>('import');
  keyStatus = $state<KeyStatus>('none');
  keyNotice = $state('');
  savingKey = $state(false);
  ready = $state(false);

  rawText = $state('');
  photos = $state<PhotoPreview[]>([]);
  dishPhotoId = $state<string | undefined>(undefined);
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
    for (const p of this.photos) {
      URL.revokeObjectURL(p.url);
    }
    this.photos = [];
    this.dishPhotoId = undefined;
  }

  destroy(): void {
    this.isOpen = false;
    this.abort();
    this.revokeAllPhotos();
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
      this.step = status === 'none' ? 'key' : 'import';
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
      this.step = 'import';
    } finally {
      this.savingKey = false;
    }
  }

  async forgetKey(): Promise<void> {
    await clearApiKey();
    this.keyStatus = 'none';
    this.keyNotice = 'API key removed from this device.';
  }

  addPhotos(fileList: FileList | File[]): void {
    const incoming = Array.from(fileList).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (incoming.length === 0) {
      this.errorMessage = 'Only image files can be attached.';
      this.errorCode = undefined;
      return;
    }

    const remaining = Math.max(0, MAX_IMPORT_IMAGES - this.photos.length);
    const accepted = incoming.slice(0, remaining);
    const created: PhotoPreview[] = accepted.map((file) => ({
      id: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
    }));

    this.photos = [...this.photos, ...created];
    this.errorMessage = '';
    this.errorCode = undefined;
    this.idleNotice =
      incoming.length > remaining
        ? `Attached up to ${MAX_IMPORT_IMAGES} photos.`
        : '';
  }

  removePhoto(id: string): void {
    const target = this.photos.find((p) => p.id === id);
    if (target) URL.revokeObjectURL(target.url);
    this.photos = this.photos.filter((p) => p.id !== id);
    if (this.dishPhotoId === id) this.dishPhotoId = undefined;
  }

  toggleDishPhoto(id: string): void {
    this.dishPhotoId = this.dishPhotoId === id ? undefined : id;
  }

  async runImport(
    onImported: (fields: ImportedRecipeFields, dishPhoto?: File) => void,
    onClose: () => void,
    existingEquipment: string[] = [],
  ): Promise<void> {
    const classified = classifyTextInput(this.rawText);
    if (!classified.url && !classified.text && this.photos.length === 0) {
      this.errorMessage = 'Paste a recipe link, recipe text, or attach a photo.';
      this.errorCode = undefined;
      return;
    }

    const apiKey = await loadApiKey();
    if (!apiKey) {
      this.keyStatus = 'none';
      this.keyNotice =
        'Saved key could not be unlocked. Paste your Gemini API key.';
      this.step = 'key';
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
      this.photos.length > 0
        ? 'Preparing photos…'
        : 'Reading recipe with Gemini…';
    this.startTimer();

    try {
      const currentPhotos = [...this.photos];
      const manualDishIdx = this.dishPhotoId
        ? currentPhotos.findIndex((p) => p.id === this.dishPhotoId)
        : -1;

      const encodedImages =
        currentPhotos.length > 0
          ? await prepareImagesForGemini(currentPhotos.map((p) => p.file))
          : [];
      if (controller.signal.aborted || seq !== this.requestSeq || !this.isOpen) {
        return;
      }

      this.stageLabel = classified.url
        ? 'Fetching & reading recipe…'
        : 'Reading recipe with Gemini…';

      const extracted = await extractRecipeWithGemini({
        apiKey,
        url: classified.url,
        text: classified.text,
        images: encodedImages,
        dishPhotoIndexHint: manualDishIdx >= 0 ? manualDishIdx : undefined,
        existingEquipment,
        signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== this.requestSeq || !this.isOpen) {
        return;
      }

      const mapped = mapExtractedToEditorInput(extracted, classified.url ?? '');
      let chosenDishFile: File | undefined;
      if (manualDishIdx >= 0) {
        chosenDishFile = currentPhotos[manualDishIdx]?.file;
      } else if (
        extracted.dishPhotoIndex !== undefined &&
        extracted.dishPhotoIndex >= 0 &&
        extracted.dishPhotoIndex < currentPhotos.length
      ) {
        chosenDishFile = currentPhotos[extracted.dishPhotoIndex]?.file;
      }

      this.rawText = '';
      this.revokeAllPhotos();
      this.stopTimer();
      this.stageLabel = '';
      this.activeController = null;
      this.busy = false;
      onImported(mapped, chosenDishFile);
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
