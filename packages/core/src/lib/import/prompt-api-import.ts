/**
 * Web-app on-device Prompt API (`LanguageModel`) recipe extractor.
 * - Scan imports run column-segmented lossless PNG OCR (`ocr-tiles.ts`) with
 *   smart cross-tile sentence stitching and `[DISH_PHOTO]` detection.
 * - Text structuring adapts automatically to recipe layout (`prompt-api-blocks.ts`
 *   + `prompt-api-extractors.ts`): explicit sections, ungrouped lists, or direct short.
 */
import {
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiRepetitionError,
  PromptApiUnavailableError,
  runStructuredPrompt,
  runTextPrompt,
} from '$lib/ai/prompt-api';
import { isAbortError } from '$lib/ai/prompt-api-budget';
import { ImportError } from './errors';
import { parseStructuredRecipe } from './mapper';
import { segmentPageToOcrTiles, stitchOcrSegments } from './ocr-tiles';
import { analyzeRecipeText, sanitizeForJsonPrompt } from './prompt-api-blocks';
import {
  extractExplicitSections,
  extractUngroupedWithBlocks,
  orderTranscribedPages,
} from './prompt-api-extractors';
import {
  buildPromptApiRecipeSchema,
  clipPromptBody,
  DEFAULT_MAX_TEXT_CHARS,
  DISH_PHOTO_MARKER,
  formatEquipmentHint,
  stripJsonFences,
  WEB_PROMPT_API_OCR_SYSTEM_PROMPT,
  WEB_PROMPT_API_SYSTEM_PROMPT,
  WEB_PROMPT_API_TEXT_BASE_SYSTEM_PROMPT,
} from './prompt-api-schemas';
import type { ExtractedRecipe } from './schema';

export {
  buildPromptApiRecipeSchema,
  WEB_PROMPT_API_OCR_SYSTEM_PROMPT,
  WEB_PROMPT_API_SYSTEM_PROMPT,
  WEB_PROMPT_API_TEXT_BASE_SYSTEM_PROMPT,
};

const MAX_OCR_TILE_CHARS = 8000;

export interface PromptApiExtractRequest {
  text?: string;
  images?: Blob[];
  /** Pre-OCR'd page texts from native Vision / ML Kit scanner or OCR bridge. */
  preTranscribedPages?: string[];
  /** Set true when preTranscribedPages are already in exact scan order. */
  preservePageOrder?: boolean;
  hasExplicitDishPhoto?: boolean;
  existingEquipment?: string[];
  signal?: AbortSignal;
  onStage?: (label: string) => void;
}

function mapPromptApiError(
  err: unknown,
  isScan: boolean,
  signal?: AbortSignal,
): never {
  if (err instanceof PromptApiModelNotReadyError) throw err;
  if (signal?.aborted || isAbortError(err)) {
    throw new ImportError('aborted', 'Import canceled.');
  }
  if (err instanceof PromptApiQuotaError) {
    throw new ImportError(
      'quota_exceeded',
      isScan
        ? 'Too many pages for on-device AI. Try fewer pages.'
        : 'Recipe text is too long for on-device AI. Shorten it.',
    );
  }
  if (err instanceof PromptApiUnavailableError) {
    throw new ImportError(
      'prompt_api_unavailable',
      'On-device AI is unavailable.',
    );
  }
  if (err instanceof PromptApiRepetitionError) {
    throw new ImportError('invalid_response', 'Could not read a valid recipe.');
  }
  throw new ImportError('invalid_response', 'Could not read a valid recipe.');
}

async function runJsonStep<T>(args: {
  systemPrompt: string;
  prefix: string;
  body: string;
  schema: Record<string, unknown>;
  isScan: boolean;
  signal?: AbortSignal;
}): Promise<T> {
  const fullPrefix = `${args.systemPrompt}\n\n${args.prefix}`;
  let raw: string;
  try {
    raw = await runStructuredPrompt({
      modality: 'text',
      systemPrompt: WEB_PROMPT_API_TEXT_BASE_SYSTEM_PROMPT,
      userPrompt: clipPromptBody(fullPrefix, args.body, DEFAULT_MAX_TEXT_CHARS),
      schema: args.schema,
      omitResponseConstraintInput: true,
      signal: args.signal,
      requireAvailable: true,
      shrinkPrompt: (ratio) =>
        clipPromptBody(
          fullPrefix,
          args.body,
          Math.floor(DEFAULT_MAX_TEXT_CHARS * ratio),
        ),
    });
  } catch (err) {
    mapPromptApiError(err, args.isScan, args.signal);
  }
  try {
    return JSON.parse(stripJsonFences(raw)) as T;
  } catch {
    throw new ImportError('invalid_response', 'Could not read a valid recipe.');
  }
}

async function transcribeScanPages(
  images: Blob[],
  hasExplicitDishPhoto: boolean,
  signal?: AbortSignal,
  onStage?: (label: string) => void,
): Promise<{ combinedText: string; detectedDishPhotoIndex?: number }> {
  const pageTileGroups: string[][] = [];
  let detectedDishPhotoIndex: number | undefined;

  for (let i = 0; i < images.length; i++) {
    onStage?.(
      images.length > 1
        ? `Reading page ${i + 1} of ${images.length}…`
        : 'Reading page…',
    );
    const tiles = await segmentPageToOcrTiles(images[i]);
    const pageSegments: string[] = [];
    for (const tile of tiles) {
      const raw = await runTextPrompt({
        modality: 'multimodal',
        systemPrompt: WEB_PROMPT_API_OCR_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                value: `Transcribe recipe page ${i + 1} of ${images.length}.`,
              },
              { type: 'image', value: tile },
            ],
          },
        ],
        signal,
        requireAvailable: true,
        maxOutputChars: MAX_OCR_TILE_CHARS,
      });
      const cleaned = raw
        .split('\n')
        .filter((line) => line.trim() !== DISH_PHOTO_MARKER)
        .join('\n')
        .trim();
      if (cleaned) pageSegments.push(cleaned);
    }

    if (pageSegments.length === 0) {
      if (!hasExplicitDishPhoto && detectedDishPhotoIndex === undefined) {
        detectedDishPhotoIndex = i;
      }
      continue;
    }
    pageTileGroups.push(pageSegments);
  }

  let orderedTileGroups = pageTileGroups;
  if (pageTileGroups.length >= 2) {
    onStage?.('Ordering pages…');
    const previews = pageTileGroups.map((tiles) => stitchOcrSegments(tiles));
    const order = await orderTranscribedPages(runJsonStep, previews, signal);
    orderedTileGroups = order.map((idx) => pageTileGroups[idx]);
  }

  return {
    combinedText: stitchOcrSegments(orderedTileGroups.flat()),
    detectedDishPhotoIndex,
  };
}

export async function extractRecipeWithPromptApi(
  req: PromptApiExtractRequest,
): Promise<ExtractedRecipe> {
  const images = req.images ?? [];
  const prePages = (req.preTranscribedPages ?? [])
    .map((p) => p.trim())
    .filter(Boolean);
  const trimmedText = req.text?.trim() ?? '';
  const isScan = images.length > 0 || prePages.length > 0;

  if (!isScan && !trimmedText) {
    throw new ImportError(
      'not_a_recipe',
      'Paste recipe text or attach a photo first.',
    );
  }

  let recipeSourceText = trimmedText;
  let detectedDishPhotoIndex: number | undefined;

  if (prePages.length > 0) {
    let orderedPages = prePages;
    if (prePages.length >= 2 && !req.preservePageOrder) {
      req.onStage?.('Ordering pages…');
      const order = await orderTranscribedPages(
        runJsonStep,
        prePages,
        req.signal,
      );
      orderedPages = order.map((idx) => prePages[idx]);
    }
    recipeSourceText = stitchOcrSegments(orderedPages);
    if (!recipeSourceText.trim()) {
      throw new ImportError(
        'not_a_recipe',
        'No recipe found. Try clearer pages or recipe text.',
      );
    }
    req.onStage?.('Preparing recipe…');
  } else if (images.length > 0) {
    try {
      const transcribed = await transcribeScanPages(
        images,
        Boolean(req.hasExplicitDishPhoto),
        req.signal,
        req.onStage,
      );
      recipeSourceText = transcribed.combinedText;
      detectedDishPhotoIndex = transcribed.detectedDishPhotoIndex;
    } catch (err) {
      mapPromptApiError(err, true, req.signal);
    }
    if (!recipeSourceText.trim()) {
      throw new ImportError(
        'not_a_recipe',
        'No recipe found. Try clearer pages or recipe text.',
      );
    }
    req.onStage?.('Preparing recipe…');
  }

  const safeText = sanitizeForJsonPrompt(recipeSourceText);
  const equipmentHint = formatEquipmentHint(req.existingEquipment);
  const analyzed = analyzeRecipeText(recipeSourceText);

  let decoded: Record<string, unknown>;
  if (analyzed.explicitSections) {
    decoded = await extractExplicitSections(
      runJsonStep,
      safeText,
      analyzed.explicitSections,
      analyzed.ingredientItems,
      equipmentHint,
      isScan,
      req.signal,
    );
  } else if (
    analyzed.ingredientItems.length >= 2 &&
    analyzed.directionBlocks.length >= 1
  ) {
    decoded = await extractUngroupedWithBlocks(
      runJsonStep,
      safeText,
      analyzed.ingredientItems,
      analyzed.directionBlocks,
      equipmentHint,
      isScan,
      req.signal,
    );
  } else {
    decoded = await runJsonStep<Record<string, unknown>>({
      systemPrompt: WEB_PROMPT_API_SYSTEM_PROMPT,
      prefix: `Extract this recipe:${equipmentHint}\n\n`,
      body: safeText,
      schema: buildPromptApiRecipeSchema(false),
      isScan,
      signal: req.signal,
    });
  }

  if (decoded.isRecipe === false) {
    throw new ImportError(
      'not_a_recipe',
      'No recipe found. Try clearer pages or recipe text.',
    );
  }

  const recipe = parseStructuredRecipe(JSON.stringify(decoded));
  if (!recipe) {
    throw new ImportError('invalid_response', 'Could not read a valid recipe.');
  }
  if (
    detectedDishPhotoIndex !== undefined &&
    recipe.dishPhotoIndex === undefined
  ) {
    recipe.dishPhotoIndex = detectedDishPhotoIndex;
  }
  return recipe;
}
