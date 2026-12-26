/**
 * Pure import capability/gate resolution helpers and provider execution runner
 * dispatching between BYOK Gemini Helium cloud and Chrome's on-device Prompt API.
 */
import {
  checkPromptApiAvailability,
  type PromptApiAvailability,
  type PromptModality,
} from '$lib/ai/prompt-api';
import { extractRecipeWithGemini, ImportError, type ImportErrorCode } from './gemini';
import {
  classifyTextInput,
  prepareImageBlobsForPromptApi,
  prepareImagesForGemini,
} from './input';
import { getKeyStatus, type KeyStatus } from './key-store';
import { mapExtractedToEditorInput } from './mapper';
import { extractRecipeWithPromptApi } from './prompt-api-import';
import type { ExtractedRecipe, ImportedRecipeFields } from './schema';

export type ImportMode = 'file' | 'url' | 'scan' | 'text' | 'key';
export type ImportGate = 'none' | 'download' | 'key';

export interface ImportCapabilities {
  keyStatus: KeyStatus;
  textAvailability: PromptApiAvailability;
  scanAvailability: PromptApiAvailability;
}

export interface ExecuteImportParams {
  mode: 'url' | 'scan' | 'text';
  apiKey?: string;
  url?: string;
  text?: string;
  pageFiles?: File[];
  dishPhotoFile?: File;
  existingEquipment?: string[];
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onStage?: (label: string) => void;
}

export function modalityForMode(mode: ImportMode): PromptModality | null {
  if (mode === 'scan') return 'multimodal';
  if (mode === 'text') return 'text';
  return null;
}

export function isPromptApiSupported(avail: PromptApiAvailability): boolean {
  return avail !== 'unavailable' && avail !== 'unsupported';
}

export function resolveImportGate(
  mode: ImportMode,
  hasApiKey: boolean,
  textAvail: PromptApiAvailability,
  scanAvail: PromptApiAvailability,
): ImportGate {
  if (mode === 'file' || mode === 'key' || hasApiKey) return 'none';
  if (mode === 'url') return 'key';

  const avail = mode === 'scan' ? scanAvail : textAvail;
  if (avail === 'available') return 'none';
  if (avail === 'downloadable' || avail === 'downloading') return 'download';
  return 'key';
}

export function fileKeyPromptPrefix(
  textAvail: PromptApiAvailability,
  scanAvail: PromptApiAvailability,
): string {
  const textSupported = isPromptApiSupported(textAvail);
  const scanSupported = isPromptApiSupported(scanAvail);
  if (textSupported && scanSupported) return 'Import from a link?';
  if (textSupported) return 'Link or scan?';
  if (scanSupported) return 'Link or text?';
  return 'Link, scan, or text?';
}

export async function checkImportCapabilities(): Promise<ImportCapabilities> {
  const [keyStatus, textAvailability, scanAvailability] = await Promise.all([
    getKeyStatus().catch(() => 'none' as const),
    checkPromptApiAvailability('text'),
    checkPromptApiAvailability('multimodal'),
  ]);
  return { keyStatus, textAvailability, scanAvailability };
}

export type ValidatedImportInput =
  | { ok: true; url?: string; text?: string; pageFiles: File[] }
  | { ok: false; error: string };

export function validateImportInputs(
  mode: 'url' | 'scan' | 'text',
  urlInput: string,
  recipeText: string,
  scanFiles: File[],
): ValidatedImportInput {
  if (mode === 'url') {
    const classified = classifyTextInput(urlInput);
    return classified.url
      ? { ok: true, url: classified.url, pageFiles: [] }
      : { ok: false, error: 'Enter a valid recipe URL.' };
  }
  if (mode === 'scan') {
    return scanFiles.length > 0
      ? { ok: true, pageFiles: scanFiles }
      : { ok: false, error: 'Add at least one recipe page.' };
  }
  const trimmed = recipeText.trim();
  return trimmed
    ? { ok: true, text: trimmed, pageFiles: [] }
    : { ok: false, error: 'Paste recipe text.' };
}

export function classifyImportFailure(err: unknown): {
  aborted: boolean;
  code?: ImportErrorCode;
  message: string;
} {
  if (err instanceof ImportError) {
    if (err.code === 'aborted') {
      return { aborted: true, message: '' };
    }
    return { aborted: false, code: err.code, message: err.message };
  }
  return {
    aborted: false,
    message: err instanceof Error ? err.message : 'Recipe import failed.',
  };
}

export async function executeRecipeImport(
  params: ExecuteImportParams,
): Promise<{ fields: ImportedRecipeFields; dishFile?: File }> {
  const pageFiles = params.pageFiles ?? [];
  const hasApiKey = Boolean(params.apiKey);

  if (params.mode === 'url' && !hasApiKey) {
    throw new ImportError('invalid_key', 'Gemini API key required.');
  }

  let extracted: ExtractedRecipe;
  if (hasApiKey && params.apiKey) {
    params.onStage?.(
      pageFiles.length > 0
        ? 'Preparing pages…'
        : params.url
          ? 'Fetching recipe…'
          : 'Reading recipe…',
    );
    const encodedImages =
      pageFiles.length > 0 ? await prepareImagesForGemini(pageFiles) : [];
    if (params.signal?.aborted) {
      throw new ImportError('aborted', 'Import canceled.');
    }
    if (pageFiles.length > 0) params.onStage?.('Reading recipe…');

    extracted = await extractRecipeWithGemini({
      apiKey: params.apiKey,
      url: params.url,
      text: params.text,
      images: encodedImages,
      existingEquipment: params.existingEquipment,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
  } else {
    params.onStage?.(
      pageFiles.length > 0 ? 'Preparing pages…' : 'Reading recipe…',
    );
    const blobs =
      pageFiles.length > 0
        ? await prepareImageBlobsForPromptApi(pageFiles)
        : [];
    if (params.signal?.aborted) {
      throw new ImportError('aborted', 'Import canceled.');
    }
    if (pageFiles.length > 0) params.onStage?.('Reading recipe…');

    extracted = await extractRecipeWithPromptApi({
      text: params.text,
      images: blobs,
      hasExplicitDishPhoto: Boolean(params.dishPhotoFile),
      existingEquipment: params.existingEquipment,
      signal: params.signal,
    });
  }

  const fields = mapExtractedToEditorInput(extracted, params.url ?? '');
  const dishFile =
    (params.mode === 'scan' || params.mode === 'text'
      ? params.dishPhotoFile
      : undefined) ??
    (params.mode === 'scan' && extracted.dishPhotoIndex !== undefined
      ? pageFiles[extracted.dishPhotoIndex]
      : undefined);

  return { fields, dishFile };
}
