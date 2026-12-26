/**
 * Reactive Svelte 5 sub-store managing Chrome on-device Prompt API availability,
 * opportunistic session warming, and user-gesture model downloads.
 */
import {
  checkPromptApiAvailability,
  downloadPromptModel,
  isNotAllowedError,
  warmPromptSession,
  type PromptApiAvailability,
  type PromptModality,
} from '$lib/ai/prompt-api';

export class ModelDownloadStore {
  textAvailability = $state<PromptApiAvailability>('unsupported');
  scanAvailability = $state<PromptApiAvailability>('unsupported');
  downloadingModality = $state<PromptModality | null>(null);
  downloadProgress = $state<number | null>(null);
  downloadError = $state('');
  downloadErrorWasNotAllowed = $state(false);
  statusAnnouncement = $state('');

  private downloadSeq = 0;

  setAvailability(
    text: PromptApiAvailability,
    scan: PromptApiAvailability,
  ): void {
    this.textAvailability = text;
    this.scanAvailability = scan;
  }

  async refreshAvailability(): Promise<void> {
    const [text, scan] = await Promise.all([
      checkPromptApiAvailability('text'),
      checkPromptApiAvailability('multimodal'),
    ]);
    this.textAvailability = text;
    this.scanAvailability = scan;
  }

  availabilityFor(modality: PromptModality | null): PromptApiAvailability {
    if (modality === 'multimodal') return this.scanAvailability;
    if (modality === 'text') return this.textAvailability;
    return 'unsupported';
  }

  isDownloading(modality: PromptModality | null): boolean {
    return modality !== null && this.downloadingModality === modality;
  }

  clearError(): void {
    this.downloadError = '';
    this.downloadErrorWasNotAllowed = false;
  }

  resetTransient(): void {
    this.clearError();
    this.statusAnnouncement = '';
  }

  warmIfReady(modality: PromptModality | null, systemPrompt: string): void {
    if (!modality) return;
    if (this.availabilityFor(modality) !== 'available') return;
    void warmPromptSession(modality, systemPrompt);
  }

  /**
   * Starts the browser's on-device model download. Must be invoked directly from a
   * user click handler; calls `downloadPromptModel()` synchronously before any `await`.
   */
  startDownload(
    modality: PromptModality,
    onReady?: (completedModality: PromptModality) => void,
  ): Promise<void> {
    if (this.downloadingModality !== null) {
      return Promise.resolve();
    }

    const seq = ++this.downloadSeq;
    const priorAvail = this.availabilityFor(modality);
    this.downloadingModality = modality;
    this.downloadProgress = null;
    this.downloadError = '';
    this.downloadErrorWasNotAllowed = false;
    this.statusAnnouncement = '';

    // Invoke downloadPromptModel synchronously before any await to preserve user gesture.
    const dlPromise = downloadPromptModel(modality, {
      onProgress: (fraction) => {
        if (seq === this.downloadSeq) {
          this.downloadProgress = fraction;
        }
      },
    });

    return dlPromise
      .then(async () => {
        const [text, scan] = await Promise.all([
          checkPromptApiAvailability('text'),
          checkPromptApiAvailability('multimodal'),
        ]);
        // Apply availability updates and invoke onReady synchronously in the same tick
        // so Svelte 5 batches focusScanOnMount before the unlocked pane mounts.
        this.textAvailability = text;
        this.scanAvailability = scan;
        if (seq !== this.downloadSeq) return;
        if (this.availabilityFor(modality) === 'available') {
          onReady?.(modality);
        }
      })
      .catch((err) => {
        if (seq !== this.downloadSeq) return;
        const notAllowed = isNotAllowedError(err);
        this.downloadErrorWasNotAllowed = notAllowed;
        this.downloadError = notAllowed
          ? priorAvail === 'downloading'
            ? 'Select Resume download to continue.'
            : 'Select Download model to start.'
          : 'Could not download AI model.';
      })
      .finally(() => {
        if (seq === this.downloadSeq) {
          this.downloadingModality = null;
          this.downloadProgress = null;
        }
      });
  }
}
