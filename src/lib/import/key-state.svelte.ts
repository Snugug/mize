/**
 * Reactive Svelte 5 sub-store wrapping encrypted/session Gemini API key operations
 * (`$lib/import/key-store`).
 */
import { destroyCachedPromptSessions } from '$lib/ai/prompt-api';
import {
  clearApiKey,
  loadApiKey,
  saveApiKey,
  type KeyStatus,
} from './key-store';

export class ImportKeyState {
  status = $state<KeyStatus>('none');
  notice = $state('');
  saving = $state(false);

  get hasKey(): boolean {
    return this.status !== 'none';
  }

  setStatus(status: KeyStatus): void {
    this.status = status;
  }

  clearNotice(): void {
    this.notice = '';
  }

  async save(
    apiKey: string,
    rememberOnDevice: boolean,
  ): Promise<{ fallbackNotice: string }> {
    this.saving = true;
    try {
      const outcome = await saveApiKey(apiKey, rememberOnDevice);
      destroyCachedPromptSessions();
      this.status = outcome.status;
      this.notice = '';
      return { fallbackNotice: outcome.fallbackNotice ?? '' };
    } finally {
      this.saving = false;
    }
  }

  async forget(): Promise<void> {
    await clearApiKey();
    this.status = 'none';
    this.notice = 'API key removed.';
  }

  async unlock(): Promise<string | undefined> {
    const apiKey = await loadApiKey();
    if (!apiKey) {
      this.status = 'none';
      this.notice = 'Saved key could not be unlocked. Paste it again.';
    }
    return apiKey;
  }
}
