/**
 * Reactive single-recipe QR sync controller for the Side Panel.
 */
import type { ImageRecord, RecipeRecord } from '$lib/types';
import {
  createSingleRecipeSyncHost,
  type SingleSyncHostHandle,
  type SingleSyncState,
} from '../sync/single-sync';

export class SyncSessionStore {
  open = $state(false);
  state = $state<SingleSyncState | null>(null);

  private host: SingleSyncHostHandle | undefined;

  start(recipe: RecipeRecord, image?: ImageRecord): void {
    this.stop();
    this.open = true;
    this.host = createSingleRecipeSyncHost({
      recipe,
      image,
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
}
