/**
 * Reactive single-recipe QR sync + target Mize origin settings controller for the Side Panel.
 */
import type { ImageRecord, RecipeRecord } from '$lib/types';
import {
  DEFAULT_MIZE_ORIGIN,
  loadMizeOrigin,
  resetMizeOrigin,
  saveMizeOrigin,
} from '../sync/settings';
import {
  createSingleRecipeSyncHost,
  type SingleSyncHostHandle,
  type SingleSyncState,
} from '../sync/single-sync';

export class SyncSessionStore {
  mizeOrigin = $state(DEFAULT_MIZE_ORIGIN);
  open = $state(false);
  state = $state<SingleSyncState | null>(null);

  private host: SingleSyncHostHandle | undefined;

  async loadSettings(): Promise<void> {
    this.mizeOrigin = await loadMizeOrigin();
  }

  start(recipe: RecipeRecord, image?: ImageRecord): void {
    this.stop();
    this.open = true;
    this.host = createSingleRecipeSyncHost({
      recipe,
      image,
      mizeOrigin: this.mizeOrigin,
      onState: (next) => {
        this.state = next;
      },
    });
  }

  stop(): void {
    this.host?.stop();
    this.host = undefined;
    this.open = false;
    this.state = null;
  }

  async updateOrigin(raw: string): Promise<string> {
    const saved = await saveMizeOrigin(raw);
    this.mizeOrigin = saved;
    return saved;
  }

  async resetOrigin(): Promise<string> {
    const origin = await resetMizeOrigin();
    this.mizeOrigin = origin;
    return origin;
  }
}
