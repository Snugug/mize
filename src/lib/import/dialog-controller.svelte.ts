/**
 * Stateful Svelte 5 controller for the 4-modality ImportRecipeDialog:
 * File (.mizerecipe), Link (URL), Scan (multimodal pages + dish photo), Text (+ dish photo),
 * Gemini API key management, and Chrome on-device Prompt API progressive enhancement.
 */
import {
  destroyCachedPromptSessions,
  PromptApiModelNotReadyError,
  type PromptApiAvailability,
  type PromptModality,
} from '$lib/ai/prompt-api';
import { parseMizeRecipeFile } from '$lib/recipe/share';
import type { ImageRecord } from '$lib/types';
import type { ImportErrorCode } from './gemini';
import { ImportMediaStore } from './import-media.svelte';
import {
  checkImportCapabilities,
  classifyImportFailure,
  executeRecipeImport,
  fileKeyPromptPrefix,
  modalityForMode,
  resolveImportGate,
  validateImportInputs,
  type ImportGate,
  type ImportMode,
} from './import-runner';
import { ImportKeyState } from './key-state.svelte';
import { ModelDownloadStore } from './model-download.svelte';
import { WEB_PROMPT_API_SYSTEM_PROMPT } from './prompt-api-import';
import type { ImportedRecipeFields } from './schema';

export type { ImportGate, ImportMode };

export interface ImportedMedia {
  file?: File;
  image?: ImageRecord;
}

export class ImportDialogController {
  mode = $state<ImportMode>('file');
  ready = $state(false);
  urlInput = $state('');
  recipeText = $state('');

  busy = $state(false);
  stageLabel = $state('');
  elapsedSec = $state(0);
  idleNotice = $state('');
  errorMessage = $state('');
  errorCode = $state<ImportErrorCode | undefined>(undefined);
  focusScanOnMount = $state(false);

  readonly keys = new ImportKeyState();
  readonly media = new ImportMediaStore();
  readonly model = new ModelDownloadStore();

  private activeController: AbortController | null = null;
  private elapsedTimer: ReturnType<typeof setInterval> | null = null;
  private openSeq = 0;
  private requestSeq = 0;
  private isOpen = false;
  private lastNonKeyMode: Exclude<ImportMode, 'key'> = 'file';

  get activeGate(): ImportGate {
    return resolveImportGate(
      this.mode,
      this.keys.hasKey,
      this.model.textAvailability,
      this.model.scanAvailability,
    );
  }

  get activeModality(): PromptModality | null {
    return modalityForMode(this.mode);
  }

  get activePromptAvailability(): PromptApiAvailability {
    return this.model.availabilityFor(this.activeModality);
  }

  get isDownloadingActiveMode(): boolean {
    return this.model.isDownloading(this.activeModality);
  }

  get isOtherModalityDownloading(): boolean {
    return (
      this.model.downloadingModality !== null && !this.isDownloadingActiveMode
    );
  }

  get canSubmitActiveMode(): boolean {
    return (
      this.ready &&
      (this.mode === 'url' || this.mode === 'scan' || this.mode === 'text') &&
      this.activeGate === 'none'
    );
  }

  get filePromptPrefix(): string {
    return fileKeyPromptPrefix(
      this.model.textAvailability,
      this.model.scanAvailability,
    );
  }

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
    this.activeController?.abort();
    this.activeController = null;
    this.busy = false;
    this.stageLabel = '';
  }

  destroy(): void {
    this.syncOpen(false);
    this.media.revokeAll();
  }

  setMode(next: ImportMode): void {
    if (this.busy) return;
    if (next !== 'key') this.lastNonKeyMode = next;
    this.mode = next;
    this.errorMessage = '';
    this.errorCode = undefined;
    this.idleNotice = '';
    this.focusScanOnMount = false;
    this.model.clearError();
    if (next === 'key') this.keys.clearNotice();
    if (!this.keys.hasKey) {
      this.model.warmIfReady(
        modalityForMode(next),
        WEB_PROMPT_API_SYSTEM_PROMPT,
      );
    }
  }

  syncOpen(open: boolean): void {
    this.isOpen = open;
    if (!open) {
      this.openSeq += 1;
      this.abort();
      this.focusScanOnMount = false;
      this.model.resetTransient();
      destroyCachedPromptSessions();
      return;
    }
    const seq = ++this.openSeq;
    this.ready = false;
    this.errorMessage = '';
    this.errorCode = undefined;
    this.idleNotice = '';
    this.keys.clearNotice();
    this.focusScanOnMount = false;
    this.model.resetTransient();
    void checkImportCapabilities().then((caps) => {
      if (!this.isOpen || seq !== this.openSeq) return;
      this.keys.setStatus(caps.keyStatus);
      this.model.setAvailability(caps.textAvailability, caps.scanAvailability);
      const initialMode = caps.keyStatus === 'none' ? 'file' : 'url';
      this.mode = initialMode;
      this.lastNonKeyMode = initialMode;
      this.ready = true;
    });
  }

  startModelDownload(): Promise<void> {
    const target = this.activeModality;
    if (!target) return Promise.resolve();
    this.focusScanOnMount = false;
    return this.model.startDownload(target, (completedModality) => {
      if (!this.isOpen || this.keys.hasKey) return;
      if (this.activeModality !== completedModality) return;
      if (this.activeGate !== 'none') return;
      this.model.statusAnnouncement = 'On-device AI model ready.';
      this.focusScanOnMount = this.mode === 'scan';
      this.model.warmIfReady(completedModality, WEB_PROMPT_API_SYSTEM_PROMPT);
    });
  }

  async saveKey(apiKey: string, rememberOnDevice: boolean): Promise<void> {
    const { fallbackNotice } = await this.keys.save(apiKey, rememberOnDevice);
    this.errorMessage = '';
    this.errorCode = undefined;
    this.idleNotice = fallbackNotice;
    this.mode = this.lastNonKeyMode === 'file' ? 'url' : this.lastNonKeyMode;
  }

  addScanPages(fileList: FileList | File[]): void {
    const { error, notice } = this.media.addScanPages(fileList);
    if (error) {
      this.errorMessage = error;
      return;
    }
    this.errorMessage = '';
    this.idleNotice = notice ?? '';
  }

  setDishPhoto(file: File): void {
    this.errorMessage = this.media.setDishPhoto(file) ?? '';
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
      this.media.revokeAll();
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

  async runImport(
    onImported: (fields: ImportedRecipeFields, media?: ImportedMedia) => void,
    onClose: () => void,
    existingEquipment: string[] = [],
  ): Promise<void> {
    const mode = this.mode;
    if (mode !== 'url' && mode !== 'scan' && mode !== 'text') return;

    const validated = validateImportInputs(
      mode,
      this.urlInput,
      this.recipeText,
      this.media.scanPages.map((p) => p.file),
    );
    if (!validated.ok) {
      this.errorMessage = validated.error;
      return;
    }

    let apiKey: string | undefined;
    if (this.keys.hasKey) {
      apiKey = await this.keys.unlock();
      if (!apiKey) {
        this.mode = 'key';
        return;
      }
    }

    this.abort();
    const seq = this.requestSeq;
    const controller = new AbortController();
    this.activeController = controller;
    this.busy = true;
    this.errorMessage = '';
    this.errorCode = undefined;
    this.idleNotice = '';
    this.startTimer();

    try {
      const { fields, dishFile } = await executeRecipeImport({
        mode,
        apiKey,
        url: validated.url,
        text: validated.text,
        pageFiles: validated.pageFiles,
        dishPhotoFile: this.media.dishPhoto?.file,
        existingEquipment,
        signal: controller.signal,
        onStage: (label) => {
          if (seq === this.requestSeq && this.isOpen) this.stageLabel = label;
        },
      });
      if (controller.signal.aborted || seq !== this.requestSeq || !this.isOpen) {
        return;
      }

      this.urlInput = '';
      this.recipeText = '';
      this.media.revokeAll();
      this.stopTimer();
      this.stageLabel = '';
      this.activeController = null;
      this.busy = false;
      onImported(fields, dishFile ? { file: dishFile } : undefined);
      onClose();
    } catch (err) {
      if (controller.signal.aborted || seq !== this.requestSeq || !this.isOpen) {
        return;
      }
      if (err instanceof PromptApiModelNotReadyError) {
        await this.model.refreshAvailability();
        this.stageLabel = '';
        return;
      }
      const failure = classifyImportFailure(err);
      if (!failure.aborted) {
        this.errorCode = failure.code;
        this.errorMessage = failure.message;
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
