/**
 * Reactive Svelte 5 sub-store wrapping encrypted/session Gemini API key operations
 * (`$lib/import/key-store`). Completely dead-code-eliminated when `byokGemini` is disabled.
 */
import { destroyCachedPromptSessions } from '$lib/ai/prompt-api';
import { FEATURE_BYOK_GEMINI } from '$lib/platform/features';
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
    return FEATURE_BYOK_GEMINI && this.status !== 'none';
  }

  setStatus(status: KeyStatus): void {
    this.status = FEATURE_BYOK_GEMINI ? status : 'none';
  }

  clearNotice(): void {
    this.notice = '';
  }

  async save(
    apiKey: string,
    rememberOnDevice: boolean,
  ): Promise<{ fallbackNotice: string }> {
    if (!FEATURE_BYOK_GEMINI) return { fallbackNotice: '' };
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
    if (!FEATURE_BYOK_GEMINI) return;
    await clearApiKey();
    this.status = 'none';
    this.notice = 'API key removed.';
  }

  async unlock(): Promise<string | undefined> {
    if (!FEATURE_BYOK_GEMINI) return undefined;
    const apiKey = await loadApiKey();
    if (!apiKey) {
      this.status = 'none';
      this.notice = 'Saved key could not be unlocked. Paste it again.';
    }
    return apiKey;
  }
}
