/**
 * Reactive single-recipe QR sync & `.mizerecipe` export coordinator for the Side Panel.
 */
import type { ImageRecord, RecipeRecord } from '$lib/types';
import {
  createSingleRecipeSyncHost,
  type SingleSyncHostHandle,
  type SingleSyncState,
} from '../sync/single-sync';
import { downloadMizeRecipeFile } from './draft';

export type ExportAction = 'sync' | 'download';

export class SyncSessionStore {
  open = $state(false);
  state = $state<SingleSyncState | null>(null);
  downloaded = $state(false);
  exporting = $state<ExportAction | null>(null);
  preparing = $state<ExportAction | null>(null);

  private host: SingleSyncHostHandle | undefined;
  private downloadResetTimer: ReturnType<typeof setTimeout> | undefined;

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

  async download(recipe: RecipeRecord, image?: ImageRecord): Promise<void> {
    await downloadMizeRecipeFile(recipe, image);
    this.downloaded = true;
    clearTimeout(this.downloadResetTimer);
    this.downloadResetTimer = setTimeout(() => {
      this.downloaded = false;
    }, 2200);
  }

  stop(): void {
    this.host?.stop();
    this.host = undefined;
    this.open = false;
    this.state = null;
  }

  dispose(): void {
    this.stop();
    clearTimeout(this.downloadResetTimer);
  }
}
