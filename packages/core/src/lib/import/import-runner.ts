/**
 * Pure import capability/gate resolution helpers and provider execution runner
 * dispatching between BYOK Gemini Helium cloud (web), Chrome's on-device Prompt API
 * (web), and native on-device LLM + native OCR scanner + CORS-free URL fetch (iOS/Android).
 */
import {
  checkPromptApiAvailability,
  PromptApiModelNotReadyError,
  type PromptApiAvailability,
  type PromptModality,
} from '$lib/ai/prompt-api';
import {
  isNativeBridgeAvailable,
  type ScannedRecipePage,
} from '$lib/platform/bridge';
import {
  FEATURE_BYOK_GEMINI,
  FEATURE_NATIVE_LLM,
  FEATURE_NATIVE_OCR_SCANNER,
  FEATURE_NATIVE_URL_FETCH,
  isFeatureEnabled,
} from '$lib/platform/features';
import { nativeRpc } from '$lib/platform/native-rpc';
import { base64ToBytes, bytesToBase64 } from '$lib/sync/secret';
import { ImportError, type ImportErrorCode } from './errors';
import { extractRecipeWithGemini } from './gemini';
import {
  classifyTextInput,
  prepareImageBlobsForPromptApi,
  prepareImagesForGemini,
} from './input';
import { getKeyStatus, type KeyStatus } from './key-store';
import { mapExtractedToEditorInput } from './mapper';
import {
  fetchOrCaptureNativeUrl,
  importScrapedPageWithNativeLlm,
} from './native-url';
import { extractRecipeWithPromptApi } from './prompt-api-import';
import type { ExtractedRecipe, ImportedRecipeFields } from './schema';

export type ImportMode = 'file' | 'url' | 'scan' | 'text' | 'key';
export type ImportGate = 'none' | 'download' | 'key' | 'unavailable';

const DISH_PHOTO_OCR_CHAR_THRESHOLD = 20;

export interface ImportCapabilities {
  keyStatus: KeyStatus;
  textAvailability: PromptApiAvailability;
  scanAvailability: PromptApiAvailability;
}

export interface ResolveImportGateOptions {
  byokGemini?: boolean;
  nativeUrlFetch?: boolean;
}

export interface ExecuteImportParams {
  mode: 'url' | 'scan' | 'text';
  apiKey?: string;
  url?: string;
  text?: string;
  pageFiles?: File[];
  /** Pre-scanned pages from `scanner.scanRecipePages()` on native. */
  scannedPages?: ScannedRecipePage[];
  dishPhotoFile?: File;
  existingEquipment?: string[];
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onStage?: (label: string) => void;
}

export function modalityForMode(mode: ImportMode): PromptModality | null {
  if (mode === 'scan') return 'multimodal';
  if (mode === 'text') return 'text';
  if (mode === 'url' && FEATURE_NATIVE_LLM) return 'text';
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
  options?: ResolveImportGateOptions,
): ImportGate {
  const byokGemini = options?.byokGemini ?? FEATURE_BYOK_GEMINI;

  if (mode === 'file') {
    return 'none';
  }
  if (byokGemini) {
    if (mode === 'key' || hasApiKey) return 'none';
    if (mode === 'url') return 'key';

    const avail = mode === 'scan' ? scanAvail : textAvail;
    if (avail === 'available') return 'none';
    if (avail === 'downloadable' || avail === 'downloading') return 'download';
    return 'key';
  }

  // Non-BYOK (native iOS/Android): AI modes require on-device LLM; no API key fallback
  if (mode === 'key') return 'unavailable';
  if (mode === 'url' && options?.nativeUrlFetch === false) {
    return 'unavailable';
  }
  if (
    mode === 'url' &&
    options?.nativeUrlFetch === undefined &&
    (!FEATURE_NATIVE_URL_FETCH || !isFeatureEnabled('nativeUrlFetch'))
  ) {
    return 'unavailable';
  }

  const avail = mode === 'scan' ? scanAvail : textAvail;
  if (avail === 'available') return 'none';
  if (avail === 'downloadable' || avail === 'downloading') return 'download';
  return 'unavailable';
}

export async function checkImportCapabilities(): Promise<ImportCapabilities> {
  const [keyStatus, textAvailability, scanAvailability] = await Promise.all([
    FEATURE_BYOK_GEMINI
      ? getKeyStatus().catch(() => 'none' as const)
      : Promise.resolve('none' as const),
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
  if (
    err instanceof Error &&
    (err.name === 'AbortError' ||
      (typeof DOMException !== 'undefined' &&
        err instanceof DOMException &&
        err.name === 'AbortError'))
  ) {
    return { aborted: true, message: '' };
  }
  return {
    aborted: false,
    message: err instanceof Error ? err.message : 'Recipe import failed.',
  };
}

async function ensureNativeLlmReady(): Promise<void> {
  const avail = await checkPromptApiAvailability('text');
  if (avail === 'available') return;
  if (avail === 'downloadable' || avail === 'downloading') {
    throw new PromptApiModelNotReadyError();
  }
  throw new ImportError(
    'prompt_api_unavailable',
    'On-device AI is not available on this device.',
  );
}

function fileFromScannedPageImage(page: ScannedRecipePage): File | undefined {
  if (!page.imageBase64) return undefined;
  try {
    const mimeType = page.mimeType || 'image/jpeg';
    const bytes = base64ToBytes(page.imageBase64);
    if (bytes.byteLength === 0) return undefined;
    const ext = mimeType.includes('png')
      ? 'png'
      : mimeType.includes('webp')
        ? 'webp'
        : 'jpg';
    return new File([bytes], `dish.${ext}`, { type: mimeType });
  } catch {
    return undefined;
  }
}

async function encodeFilesForNativeOcr(
  files: readonly File[],
): Promise<Array<{ base64: string; mimeType: string }>> {
  const results: Array<{ base64: string; mimeType: string }> = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    results.push({
      base64: bytesToBase64(bytes),
      mimeType: file.type || 'image/jpeg',
    });
  }
  return results;
}

export async function executeRecipeImport(
  params: ExecuteImportParams,
): Promise<{ fields: ImportedRecipeFields; dishFile?: File }> {
  const pageFiles = params.pageFiles ?? [];
  const hasApiKey = FEATURE_BYOK_GEMINI && Boolean(params.apiKey);

  // Native CORS-free URL fetch + authenticated WebView fallback + native LLM structuring
  if (
    params.mode === 'url' &&
    !hasApiKey &&
    FEATURE_NATIVE_URL_FETCH &&
    isFeatureEnabled('nativeUrlFetch') &&
    isNativeBridgeAvailable()
  ) {
    if (!params.url) {
      throw new ImportError('not_a_recipe', 'Enter a valid recipe URL.');
    }
    await ensureNativeLlmReady();
    const fetched = await fetchOrCaptureNativeUrl(params.url, {
      onStage: params.onStage,
      signal: params.signal,
    });
    if (fetched.cancelled) {
      throw new ImportError('aborted', 'Import canceled.');
    }
    return importScrapedPageWithNativeLlm(fetched.page, {
      existingEquipment: params.existingEquipment,
      signal: params.signal,
      onStage: params.onStage,
    });
  }

  if (params.mode === 'url' && !hasApiKey) {
    if (FEATURE_BYOK_GEMINI) {
      throw new ImportError('invalid_key', 'Gemini API key required.');
    }
    throw new ImportError(
      'prompt_api_unavailable',
      'On-device AI is not available on this device.',
    );
  }

  // Native Document Scanner / Native OCR -> Native text LLM
  if (
    params.mode === 'scan' &&
    !hasApiKey &&
    FEATURE_NATIVE_OCR_SCANNER &&
    isFeatureEnabled('nativeOcrScanner') &&
    isNativeBridgeAvailable()
  ) {
    await ensureNativeLlmReady();

    if (params.scannedPages && params.scannedPages.length > 0) {
      const textPages: string[] = [];
      let scannedDishFile: File | undefined;
      let fallbackImageFile: File | undefined;

      for (const page of params.scannedPages) {
        const trimmed = page.text.trim();
        if (trimmed.length >= DISH_PHOTO_OCR_CHAR_THRESHOLD) {
          textPages.push(trimmed);
          if (!fallbackImageFile && page.imageBase64) {
            fallbackImageFile = fileFromScannedPageImage(page);
          }
        } else {
          if (trimmed.length > 0) {
            textPages.push(trimmed);
          }
          if (!scannedDishFile && page.imageBase64) {
            scannedDishFile = fileFromScannedPageImage(page);
          }
        }
      }

      if (textPages.length === 0) {
        throw new ImportError(
          'not_a_recipe',
          'No recipe text found on scanned pages.',
        );
      }

      params.onStage?.('Reading recipe…');
      const extracted = await extractRecipeWithPromptApi({
        preTranscribedPages: textPages,
        preservePageOrder: true,
        hasExplicitDishPhoto: Boolean(params.dishPhotoFile || scannedDishFile),
        existingEquipment: params.existingEquipment,
        signal: params.signal,
        onStage: params.onStage,
      });
      const fields = mapExtractedToEditorInput(extracted, params.url ?? '');
      return {
        fields,
        dishFile: params.dishPhotoFile ?? scannedDishFile ?? fallbackImageFile,
      };
    }

    if (pageFiles.length > 0) {
      params.onStage?.('Reading pages…');
      const encoded = await encodeFilesForNativeOcr(pageFiles);
      if (params.signal?.aborted) {
        throw new ImportError('aborted', 'Import canceled.');
      }
      const ocr = await nativeRpc('scanner.ocrImages', { images: encoded });
      if (params.signal?.aborted) {
        throw new ImportError('aborted', 'Import canceled.');
      }

      const textPages: string[] = [];
      let detectedDishIdx: number | undefined;
      ocr.pages.forEach((page, idx) => {
        const trimmed = page.text.trim();
        if (trimmed.length < DISH_PHOTO_OCR_CHAR_THRESHOLD) {
          if (!params.dishPhotoFile && detectedDishIdx === undefined) {
            detectedDishIdx = idx;
          }
        } else {
          textPages.push(trimmed);
        }
      });

      if (textPages.length === 0) {
        throw new ImportError(
          'not_a_recipe',
          'No recipe found. Try clearer pages or recipe text.',
        );
      }

      params.onStage?.('Reading recipe…');
      const extracted = await extractRecipeWithPromptApi({
        preTranscribedPages: textPages,
        preservePageOrder: false,
        hasExplicitDishPhoto: Boolean(params.dishPhotoFile),
        existingEquipment: params.existingEquipment,
        signal: params.signal,
        onStage: params.onStage,
      });
      const fields = mapExtractedToEditorInput(extracted, params.url ?? '');
      const dishFile =
        params.dishPhotoFile ??
        (detectedDishIdx !== undefined ? pageFiles[detectedDishIdx] : undefined);
      return { fields, dishFile };
    }
  }

  let extracted: ExtractedRecipe;
  if (FEATURE_BYOK_GEMINI && hasApiKey && params.apiKey) {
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
      onStage: params.onStage,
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
