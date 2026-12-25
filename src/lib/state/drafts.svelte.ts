/**
 * Local-only in-progress recipe draft persistence (debounced auto-save + pagehide flush).
 * Never mutates the saved `recipes` store until the user explicitly clicks Save.
 */
import { database } from '$lib/db/client';
import { ensureImageUrl, refreshDraftKeys } from '$lib/state/cookbook.svelte';
import type { RecipeDraftRecord } from '$lib/types';

export function draftKeyFor(recipeId?: string): string {
  return recipeId ? `recipe:${recipeId}` : 'recipe:new';
}

export function isDraftMeaningful(draft: RecipeDraftRecord): boolean {
  if (draft.name.trim()) return true;
  if (draft.source.trim()) return true;
  if (draft.equipmentInput.trim()) return true;
  if (draft.imageHash) return true;
  if ((draft.variants?.length ?? 0) > 0) return true;
  return draft.groups.some(
    (g) =>
      Boolean(g.title?.trim()) ||
      g.ingredients.length > 0 ||
      Boolean(g.procedure.trim()),
  );
}

export async function loadDraft(
  recipeId?: string,
): Promise<RecipeDraftRecord | undefined> {
  const draft = await database.getDraft(draftKeyFor(recipeId));
  if (draft?.imageHash) {
    void ensureImageUrl(draft.imageHash);
  }
  return draft;
}

export async function saveDraftNow(draft: RecipeDraftRecord): Promise<void> {
  const plain: RecipeDraftRecord = structuredClone($state.snapshot(draft));
  plain.updatedAt = Date.now();
  await database.putDraft(plain);
  await refreshDraftKeys();
}

export async function clearDraft(recipeId?: string): Promise<void> {
  await database.deleteDraft(draftKeyFor(recipeId));
  await refreshDraftKeys();
}

export function createDraftAutosaver(
  getDraftSnapshot: () => RecipeDraftRecord | null,
  delayMs = 300,
): {
  schedule: () => void;
  flush: () => void;
  cancel: () => void;
} {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cancel = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };

  const flush = (): void => {
    cancel();
    const snap = getDraftSnapshot();
    if (!snap) return;
    if (isDraftMeaningful(snap)) {
      void saveDraftNow(snap);
    }
  };

  const schedule = (): void => {
    cancel();
    timer = setTimeout(flush, delayMs);
  };

  return { schedule, flush, cancel };
}
