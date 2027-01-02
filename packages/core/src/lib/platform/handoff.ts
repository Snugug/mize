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
import { isSafePublicHttpUrl } from '$lib/net/safe-url';
import { parseMizeRecipeFile } from '$lib/recipe/share';
import { cookbook, loadCookbook } from '$lib/state/cookbook.svelte';
import { navigate } from '$lib/state/router.svelte';
import { readArchive } from '$lib/sync/archive';
import { formatMergeSummary } from '$lib/sync/format-summary';
import { base64ToBytes } from '$lib/sync/secret';
import { isAllowedImageMimeType, isRecord } from '$lib/sync/validate';
import type { ImageRecord, MergeSummary } from '$lib/types';
import {
  isNativeBridgeAvailable,
  type NativeHandoffEnvelope,
  type NativeHandoffPayload,
} from './bridge';
import {
  FEATURE_NATIVE_SHARE_TARGET,
  isFeatureEnabled,
} from './features';
import {
  _resetHandoffStateForTests,
  clearHandoffMessage,
  consumePendingHandoffRecipe,
  dismissPendingHandoffArchive,
  handoffState,
  type PendingHandoffArchive,
  type PendingHandoffRecipe,
} from './handoff-state.svelte';
import { nativeRpc, onNativeEvent } from './native-rpc';

export {
  clearHandoffMessage,
  consumePendingHandoffRecipe,
  dismissPendingHandoffArchive,
  handoffState,
  type PendingHandoffArchive,
  type PendingHandoffRecipe,
};

const MAX_SEEN_IDS = 256;
const DISH_PHOTO_OCR_CHAR_THRESHOLD = 20;

export const MAX_HANDOFF_QUEUE_DEPTH = 20;
export const MAX_HANDOFF_TEXT_BYTES = 200 * 1024;
export const MAX_HANDOFF_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_HANDOFF_IMAGES = 6;
export const MAX_HANDOFF_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_HANDOFF_SCRAPED_BYTES = 512 * 1024;
const MAX_HANDOFF_ID_LENGTH = 256;
const MAX_HANDOFF_URL_LENGTH = 4096;
const MAX_HANDOFF_IMAGE_BASE64_LEN =
  Math.ceil(MAX_HANDOFF_IMAGE_BYTES / 3) * 4 + 4;

const textEncoder = new TextEncoder();

const seenIds = new Set<string>();
const queue: NativeHandoffEnvelope[] = [];
let processing = false;

function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength;
}

function recordSeenId(id: string): boolean {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > MAX_HANDOFF_ID_LENGTH) return false;
  if (seenIds.has(trimmed)) return false;
  seenIds.add(trimmed);
  if (seenIds.size > MAX_SEEN_IDS) {
    const oldest = seenIds.values().next().value;
    if (oldest !== undefined) seenIds.delete(oldest);
  }
  return true;
}

function validateHandoffPayload(
  raw: unknown,
): { ok: true; payload: NativeHandoffPayload } | { ok: false; reason: string } {
  if (!isRecord(raw) || typeof raw.kind !== 'string') {
    return { ok: false, reason: 'Invalid shared item payload.' };
  }

  switch (raw.kind) {
    case 'file': {
      if (typeof raw.filename !== 'string' || typeof raw.content !== 'string') {
        return { ok: false, reason: 'Invalid shared recipe file.' };
      }
      if (
        raw.content.length > MAX_HANDOFF_FILE_BYTES ||
        utf8ByteLength(raw.content) > MAX_HANDOFF_FILE_BYTES
      ) {
        return {
          ok: false,
          reason: 'Shared file exceeds the 25 MB size limit.',
        };
      }
      return {
        ok: true,
        payload: {
          kind: 'file',
          filename: raw.filename.slice(0, 255),
          content: raw.content,
        },
      };
    }

    case 'text': {
      if (typeof raw.text !== 'string') {
        return { ok: false, reason: 'Invalid shared recipe text.' };
      }
      if (
        raw.text.length > MAX_HANDOFF_TEXT_BYTES ||
        utf8ByteLength(raw.text) > MAX_HANDOFF_TEXT_BYTES
      ) {
        return {
          ok: false,
          reason: 'Shared text exceeds the 200 KB size limit.',
        };
      }
      return {
        ok: true,
        payload: { kind: 'text', text: raw.text },
      };
    }

    case 'url': {
      if (
        typeof raw.url !== 'string' ||
        raw.url.length > MAX_HANDOFF_URL_LENGTH ||
        !isSafePublicHttpUrl(raw.url)
      ) {
        return {
          ok: false,
          reason: 'Only public http(s) recipe URLs can be imported.',
        };
      }
      return {
        ok: true,
        payload: {
          kind: 'url',
          url: raw.url.trim(),
          ...(typeof raw.title === 'string'
            ? { title: raw.title.slice(0, 300) }
            : {}),
        },
      };
    }

    case 'scraped-page': {
      const page = raw.page;
      if (
        !isRecord(page) ||
        typeof page.url !== 'string' ||
        typeof page.title !== 'string' ||
        typeof page.originHost !== 'string' ||
        typeof page.pageText !== 'string' ||
        !Array.isArray(page.imageCandidates)
      ) {
        return { ok: false, reason: 'Invalid shared webpage payload.' };
      }
      if (page.url.trim() && !isSafePublicHttpUrl(page.url)) {
        return {
          ok: false,
          reason: 'Only public http(s) recipe pages can be imported.',
        };
      }
      let serializedSize = 0;
      try {
        serializedSize = utf8ByteLength(JSON.stringify(page));
      } catch {
        return { ok: false, reason: 'Invalid shared webpage payload.' };
      }
      if (serializedSize > MAX_HANDOFF_SCRAPED_BYTES) {
        return {
          ok: false,
          reason: 'Shared webpage data exceeds size limit.',
        };
      }
      const safeCandidates = page.imageCandidates
        .filter(
          (candidate): candidate is string =>
            typeof candidate === 'string' && isSafePublicHttpUrl(candidate),
        )
        .slice(0, 8);
      return {
        ok: true,
        payload: {
          kind: 'scraped-page',
          page: {
            url: page.url.trim(),
            title: page.title,
            originHost: page.originHost,
            structured: (page.structured ?? null) as NativeHandoffPayload extends {
              kind: 'scraped-page';
              page: infer P;
            }
              ? P extends { structured: infer S }
                ? S
                : never
              : never,
            pageText: page.pageText,
            imageCandidates: safeCandidates,
          },
        },
      };
    }

    case 'images': {
      if (!Array.isArray(raw.images) || raw.images.length === 0) {
        return { ok: false, reason: 'No images found in shared item.' };
      }
      if (raw.images.length > MAX_HANDOFF_IMAGES) {
        return {
          ok: false,
          reason: `Too many shared images (maximum ${MAX_HANDOFF_IMAGES}).`,
        };
      }
      const validated: Array<{
        base64: string;
        mimeType: string;
        filename?: string;
      }> = [];
      for (const item of raw.images) {
        if (
          !isRecord(item) ||
          typeof item.base64 !== 'string' ||
          item.base64.length === 0 ||
          item.base64.length > MAX_HANDOFF_IMAGE_BASE64_LEN ||
          !isAllowedImageMimeType(item.mimeType)
        ) {
          return {
            ok: false,
            reason: 'Shared image has an unsupported type or exceeds the 15 MB limit.',
          };
        }
        let decoded: Uint8Array;
        try {
          decoded = base64ToBytes(item.base64);
        } catch {
          return { ok: false, reason: 'Could not decode shared image.' };
        }
        if (
          decoded.byteLength === 0 ||
          decoded.byteLength > MAX_HANDOFF_IMAGE_BYTES
        ) {
          return {
            ok: false,
            reason: 'Shared image exceeds the 15 MB size limit.',
          };
        }
        validated.push({
          base64: item.base64,
          mimeType: item.mimeType.split(';')[0].trim().toLowerCase(),
          ...(typeof item.filename === 'string'
            ? { filename: item.filename.slice(0, 255) }
            : {}),
        });
      }
      return {
        ok: true,
        payload: { kind: 'images', images: validated },
      };
    }

    default:
      return { ok: false, reason: 'Unsupported shared item type.' };
  }
}

export function validateHandoffEnvelope(
  raw: unknown,
):
  | { ok: true; envelope: NativeHandoffEnvelope }
  | { ok: false; reason: string; invalidId?: boolean } {
  if (!isRecord(raw)) {
    return { ok: false, reason: 'Invalid shared item.', invalidId: true };
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id || id.length > MAX_HANDOFF_ID_LENGTH) {
    return { ok: false, reason: 'Invalid shared item identifier.', invalidId: true };
  }
  if (typeof raw.receivedAt !== 'number' || !Number.isFinite(raw.receivedAt)) {
    return { ok: false, reason: 'Invalid shared item timestamp.' };
  }
  const payloadResult = validateHandoffPayload(raw.payload);
  if (!payloadResult.ok) {
    return { ok: false, reason: payloadResult.reason };
  }
  return {
    ok: true,
    envelope: {
      id,
      receivedAt: raw.receivedAt,
      payload: payloadResult.payload,
    },
  };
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

function makeToken(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `handoff-${Date.now()}`;
}

function stageNewRecipeDraft(input: {
  fields: ImportedRecipeFields;
  dishFile?: File;
  image?: ImageRecord;
}): void {
  handoffState.pendingImport = {
    token: makeToken(),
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
  if (
    !isAllowedImageMimeType(mimeType) ||
    base64.length === 0 ||
    base64.length > MAX_HANDOFF_IMAGE_BASE64_LEN
  ) {
    return undefined;
  }
  const cleanMime = mimeType.split(';')[0].trim().toLowerCase();
  try {
    const bytes = base64ToBytes(base64);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_HANDOFF_IMAGE_BYTES) {
      return undefined;
    }
    const ext = cleanMime.includes('png')
      ? 'png'
      : cleanMime.includes('webp')
        ? 'webp'
        : cleanMime.includes('avif')
          ? 'avif'
          : cleanMime.includes('gif')
            ? 'gif'
            : 'jpg';
    return new File([bytes], filename || `dish.${ext}`, {
      type: cleanMime,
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
  const deletedRecipes = archive.recipes.length - liveRecipes.length;
  const liveMeals = archive.meals.filter((m) => !m.deletedAt);
  const deletedMeals = archive.meals.length - liveMeals.length;

  const looksLikeCookbookArchive =
    isArchiveFilename ||
    liveRecipes.length > 1 ||
    deletedRecipes > 0 ||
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

  if (
    archive.recipes.length === 0 &&
    archive.meals.length === 0 &&
    archive.images.length === 0 &&
    !archive.grocery &&
    archive.sessions.length === 0
  ) {
    handoffState.error = 'No recipes or cookbook data found in shared file.';
    return;
  }

  // Never silently merge cookbook archives: stage for explicit user confirmation.
  handoffState.pendingArchiveImport = {
    token: makeToken(),
    filename: filename || 'shared.recipebook',
    archive: {
      recipes: archive.recipes,
      meals: archive.meals,
      images: archive.images,
      ...(archive.grocery ? { grocery: archive.grocery } : {}),
      sessions: archive.sessions,
    },
    counts: {
      recipes: liveRecipes.length,
      deletedRecipes,
      meals: liveMeals.length,
      deletedMeals,
      images: archive.images.length,
      hasGrocery: Boolean(archive.grocery),
      sessions: archive.sessions.length,
    },
  };
}

export async function confirmPendingHandoffArchive(): Promise<MergeSummary | null> {
  const pending = handoffState.pendingArchiveImport;
  if (!pending) return null;
  handoffState.pendingArchiveImport = null;
  handoffState.error = '';
  handoffState.notice = '';
  handoffState.busy = true;
  handoffState.stageLabel = 'Importing cookbook…';
  try {
    const { archive } = pending;
    const summary = await database.mergeArchive({
      recipes: archive.recipes,
      meals: archive.meals,
      images: archive.images,
      ...(archive.grocery ? { grocery: archive.grocery } : {}),
      ...(archive.sessions.length > 0 ? { sessions: archive.sessions } : {}),
    });
    await loadCookbook();
    handoffState.notice = `Imported cookbook: ${formatMergeSummary(summary)}.`;
    return summary;
  } catch (err) {
    const failure = classifyImportFailure(err);
    if (!failure.aborted) {
      handoffState.error = failure.message;
    }
    return null;
  } finally {
    handoffState.busy = false;
    handoffState.stageLabel = '';
  }
}

export async function processHandoffEnvelope(
  rawEnvelope: NativeHandoffEnvelope,
): Promise<void> {
  const validated = validateHandoffEnvelope(rawEnvelope);
  if (!validated.ok) {
    handoffState.error = validated.reason;
    return;
  }
  const { payload } = validated.envelope;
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
  const validated = validateHandoffEnvelope(envelope);
  if (!validated.ok) {
    if (!validated.invalidId) {
      handoffState.error = validated.reason;
    }
    return Promise.resolve();
  }
  if (!recordSeenId(validated.envelope.id)) {
    return Promise.resolve();
  }
  if (queue.length >= MAX_HANDOFF_QUEUE_DEPTH) {
    handoffState.error = 'Too many pending shared items. Please try again shortly.';
    return Promise.resolve();
  }
  queue.push(validated.envelope);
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
    const rawItems = Array.isArray(res?.items) ? res.items : [];
    const validEnvelopes: NativeHandoffEnvelope[] = [];
    for (const item of rawItems) {
      const validated = validateHandoffEnvelope(item);
      if (validated.ok) {
        validEnvelopes.push(validated.envelope);
      }
    }
    const sorted = validEnvelopes.sort((a, b) => a.receivedAt - b.receivedAt);
    for (const item of sorted) {
      if (queue.length >= MAX_HANDOFF_QUEUE_DEPTH) break;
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
