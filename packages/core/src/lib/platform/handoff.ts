/**
 * Native Share Sheet / Open-In handoff pipeline (`share.consumePendingHandoffs`
 * + `native:handoff` push events). Deduplicates envelopes by `envelope.id` and
 * processes all 5 payload kinds (`scraped-page`, `url`, `text`, `images`, `file`),
 * staging imported recipes directly into a new draft in `RecipeEditorView`.
 */
import { checkPromptApiAvailability } from '$lib/ai/prompt-api';
import { database } from '$lib/db/client';
import { classifyImportFailure } from '$lib/import/import-runner';
import { mapExtractedToEditorInput } from '$lib/import/mapper';
import {
  fetchOrCaptureNativeUrl,
  importScrapedPageWithNativeLlm,
} from '$lib/import/native-url';
import { extractRecipeWithPromptApi } from '$lib/import/prompt-api-import';
import type { ImportedRecipeFields } from '$lib/import/schema';
import { parseMizeRecipeFile } from '$lib/recipe/share';
import { cookbook, loadCookbook } from '$lib/state/cookbook.svelte';
import { navigate } from '$lib/state/router.svelte';
import { readArchive } from '$lib/sync/archive';
import { formatMergeSummary } from '$lib/sync/format-summary';
import { base64ToBytes } from '$lib/sync/secret';
import type { ImageRecord } from '$lib/types';
import {
  isNativeBridgeAvailable,
  type NativeHandoffEnvelope,
} from './bridge';
import {
  FEATURE_NATIVE_SHARE_TARGET,
  isFeatureEnabled,
} from './features';
import {
  _resetHandoffStateForTests,
  clearHandoffMessage,
  consumePendingHandoffRecipe,
  handoffState,
  type PendingHandoffRecipe,
} from './handoff-state.svelte';
import { nativeRpc, onNativeEvent } from './native-rpc';

export {
  clearHandoffMessage,
  consumePendingHandoffRecipe,
  handoffState,
  type PendingHandoffRecipe,
};

const MAX_SEEN_IDS = 256;
const DISH_PHOTO_OCR_CHAR_THRESHOLD = 20;

const seenIds = new Set<string>();
const queue: NativeHandoffEnvelope[] = [];
let processing = false;

function recordSeenId(id: string): boolean {
  if (!id) return true;
  if (seenIds.has(id)) return false;
  seenIds.add(id);
  if (seenIds.size > MAX_SEEN_IDS) {
    const oldest = seenIds.values().next().value;
    if (oldest !== undefined) seenIds.delete(oldest);
  }
  return true;
}

function getExistingEquipment(): string[] {
  const seen = new Map<string, string>();
  const add = (list?: readonly string[]) => {
    if (!list) return;
    for (const eq of list) {
      const key = eq.trim().toLowerCase();
      if (key && !seen.has(key)) seen.set(key, eq.trim());
    }
  };
  for (const r of cookbook.recipes) {
    add(r.equipment);
    for (const v of r.variants ?? []) add(v.equipment);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

function stageNewRecipeDraft(input: {
  fields: ImportedRecipeFields;
  dishFile?: File;
  image?: ImageRecord;
}): void {
  const token =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `handoff-${Date.now()}`;
  handoffState.pendingImport = {
    token,
    fields: input.fields,
    ...(input.dishFile ? { dishFile: input.dishFile } : {}),
    ...(input.image ? { image: input.image } : {}),
  };
  navigate('/recipe/new');
}

async function ensureLlmAvailableForHandoff(): Promise<boolean> {
  const avail = await checkPromptApiAvailability('text');
  if (avail === 'available') return true;
  if (avail === 'downloadable' || avail === 'downloading') {
    handoffState.error =
      'Download the on-device AI model in Import Recipe before importing shared recipes.';
    return false;
  }
  handoffState.error =
    'On-device AI is not available on this device to import recipes.';
  return false;
}

function fileFromBase64(
  base64: string,
  mimeType: string,
  filename?: string,
): File | undefined {
  try {
    const bytes = base64ToBytes(base64);
    if (bytes.byteLength === 0) return undefined;
    const ext = mimeType.includes('png')
      ? 'png'
      : mimeType.includes('webp')
        ? 'webp'
        : 'jpg';
    return new File([bytes], filename || `dish.${ext}`, {
      type: mimeType || 'image/jpeg',
    });
  } catch {
    return undefined;
  }
}

async function handleFilePayload(
  filename: string,
  content: string,
): Promise<void> {
  const lower = filename.toLowerCase();
  const isArchiveFilename = lower.endsWith('.recipebook');

  let archive: ReturnType<typeof readArchive>;
  try {
    archive = readArchive(content);
  } catch {
    handoffState.error = 'Could not read shared recipe file.';
    return;
  }

  const liveRecipes = archive.recipes.filter((r) => !r.deletedAt);
  const looksLikeCookbookArchive =
    isArchiveFilename ||
    liveRecipes.length > 1 ||
    archive.meals.length > 0 ||
    Boolean(archive.grocery) ||
    archive.sessions.length > 0;

  if (!looksLikeCookbookArchive && liveRecipes.length === 1) {
    const file = new File([content], filename || 'shared.mizerecipe', {
      type: 'application/json',
    });
    const parsed = await parseMizeRecipeFile(file);
    stageNewRecipeDraft({ fields: parsed.fields, image: parsed.image });
    return;
  }

  const summary = await database.mergeArchive({
    recipes: archive.recipes,
    meals: archive.meals,
    images: archive.images,
    ...(archive.grocery ? { grocery: archive.grocery } : {}),
    ...(archive.sessions.length > 0 ? { sessions: archive.sessions } : {}),
  });
  await loadCookbook();
  handoffState.notice = `Imported cookbook: ${formatMergeSummary(summary)}.`;
}

export async function processHandoffEnvelope(
  envelope: NativeHandoffEnvelope,
): Promise<void> {
  const { payload } = envelope;
  handoffState.error = '';
  handoffState.notice = '';
  handoffState.busy = true;
  handoffState.stageLabel = 'Importing shared item…';

  try {
    if (payload.kind === 'file') {
      handoffState.stageLabel = 'Opening recipe file…';
      await handleFilePayload(payload.filename, payload.content);
      return;
    }

    // All AI-powered handoffs strictly require on-device LLM availability
    if (!(await ensureLlmAvailableForHandoff())) {
      return;
    }

    const existingEquipment = getExistingEquipment();

    if (payload.kind === 'scraped-page') {
      const { fields, dishFile } = await importScrapedPageWithNativeLlm(
        payload.page,
        {
          existingEquipment,
          onStage: (label) => {
            handoffState.stageLabel = label;
          },
        },
      );
      stageNewRecipeDraft({ fields, dishFile });
      return;
    }

    if (payload.kind === 'url') {
      const fetched = await fetchOrCaptureNativeUrl(payload.url, {
        onStage: (label) => {
          handoffState.stageLabel = label;
        },
      });
      if (fetched.cancelled) return;
      const { fields, dishFile } = await importScrapedPageWithNativeLlm(
        fetched.page,
        {
          existingEquipment,
          onStage: (label) => {
            handoffState.stageLabel = label;
          },
        },
      );
      stageNewRecipeDraft({ fields, dishFile });
      return;
    }

    if (payload.kind === 'text') {
      handoffState.stageLabel = 'Reading recipe…';
      const extracted = await extractRecipeWithPromptApi({
        text: payload.text,
        existingEquipment,
        onStage: (label) => {
          handoffState.stageLabel = label;
        },
      });
      const fields = mapExtractedToEditorInput(extracted, '');
      stageNewRecipeDraft({ fields });
      return;
    }

    if (payload.kind === 'images') {
      if (payload.images.length === 0) {
        handoffState.error = 'No images found in shared item.';
        return;
      }
      handoffState.stageLabel = 'Reading shared pages…';
      const ocr = await nativeRpc('scanner.ocrImages', {
        images: payload.images.map((img) => ({
          base64: img.base64,
          mimeType: img.mimeType,
        })),
      });

      const textPages: string[] = [];
      let dishFile: File | undefined;
      ocr.pages.forEach((page, idx) => {
        const trimmed = page.text.trim();
        if (trimmed.length < DISH_PHOTO_OCR_CHAR_THRESHOLD) {
          if (!dishFile && payload.images[idx]) {
            dishFile = fileFromBase64(
              payload.images[idx].base64,
              payload.images[idx].mimeType,
              payload.images[idx].filename,
            );
          }
        } else {
          textPages.push(trimmed);
        }
      });

      if (textPages.length === 0) {
        handoffState.error = 'No recipe text found in shared images.';
        return;
      }

      handoffState.stageLabel = 'Reading recipe…';
      const extracted = await extractRecipeWithPromptApi({
        preTranscribedPages: textPages,
        preservePageOrder: false,
        hasExplicitDishPhoto: Boolean(dishFile),
        existingEquipment,
        onStage: (label) => {
          handoffState.stageLabel = label;
        },
      });
      const fields = mapExtractedToEditorInput(extracted, '');
      stageNewRecipeDraft({ fields, dishFile });
    }
  } catch (err) {
    const failure = classifyImportFailure(err);
    if (!failure.aborted) {
      handoffState.error = failure.message;
    }
  } finally {
    handoffState.busy = false;
    handoffState.stageLabel = '';
  }
}

async function drainQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    while (queue.length > 0) {
      const next = queue.shift()!;
      await processHandoffEnvelope(next);
    }
  } finally {
    processing = false;
  }
}

export function enqueueHandoffEnvelope(
  envelope: NativeHandoffEnvelope,
): Promise<void> {
  if (!envelope || !recordSeenId(envelope.id)) {
    return Promise.resolve();
  }
  queue.push(envelope);
  return drainQueue();
}

export async function flushPendingNativeHandoffs(): Promise<void> {
  if (
    !FEATURE_NATIVE_SHARE_TARGET ||
    !isFeatureEnabled('nativeShareTarget') ||
    !isNativeBridgeAvailable()
  ) {
    return;
  }
  try {
    const res = await nativeRpc('share.consumePendingHandoffs', {});
    const sorted = [...(res.items ?? [])].sort(
      (a, b) => a.receivedAt - b.receivedAt,
    );
    for (const item of sorted) {
      if (recordSeenId(item.id)) {
        queue.push(item);
      }
    }
    if (queue.length > 0) {
      await drainQueue();
    }
  } catch {
    // Ignore transient bridge errors during background flush
  }
}

/**
 * Starts native Share Sheet handoff consumption:
 * - Consumes pending handoffs on boot
 * - Subscribes to warm `native:handoff` push events
 * - Re-consumes pending handoffs on foreground visibility resume
 */
export function initNativeHandoffs(): () => void {
  if (
    !FEATURE_NATIVE_SHARE_TARGET ||
    !isFeatureEnabled('nativeShareTarget') ||
    !isNativeBridgeAvailable()
  ) {
    return () => {};
  }

  const unsubPush = onNativeEvent('native:handoff', (envelope) => {
    void enqueueHandoffEnvelope(envelope);
  });

  const onVisibility = (): void => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible'
    ) {
      void flushPendingNativeHandoffs();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  void flushPendingNativeHandoffs();

  return () => {
    unsubPush();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
  };
}

/** Test-only reset for handoff deduplication and queue state. */
export function _resetHandoffsForTests(): void {
  seenIds.clear();
  queue.length = 0;
  processing = false;
  _resetHandoffStateForTests();
}
