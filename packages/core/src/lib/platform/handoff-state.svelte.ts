/**
 * Reactive Svelte 5 state for incoming native Share Sheet / Open-In handoffs
 * (scraped pages, URLs, text, images, and `.mizerecipe`/`.recipebook` files).
 */
import type { ImportedRecipeFields } from '$lib/import/schema';
import type { ImageRecord } from '$lib/types';

export interface PendingHandoffRecipe {
  token: string;
  fields: ImportedRecipeFields;
  dishFile?: File;
  image?: ImageRecord;
}

export const handoffState = $state<{
  busy: boolean;
  stageLabel: string;
  notice: string;
  error: string;
  pendingImport: PendingHandoffRecipe | null;
}>({
  busy: false,
  stageLabel: '',
  notice: '',
  error: '',
  pendingImport: null,
});

export function consumePendingHandoffRecipe(): PendingHandoffRecipe | null {
  const item = handoffState.pendingImport;
  if (!item) return null;
  handoffState.pendingImport = null;
  return item;
}

export function clearHandoffMessage(): void {
  handoffState.notice = '';
  handoffState.error = '';
}

export function _resetHandoffStateForTests(): void {
  handoffState.busy = false;
  handoffState.stageLabel = '';
  handoffState.notice = '';
  handoffState.error = '';
  handoffState.pendingImport = null;
}
