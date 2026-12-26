/**
 * Web-app on-device Prompt API (`LanguageModel`) recipe extractor.
 * - Text imports run a compact extractive line-ID structured call (`omitResponseConstraintInput: true`):
 *   Gemini Nano selects 1-based `procedureLineIds` while TypeScript stitches 100% verbatim prose.
 * - Scan imports run a two-step pipeline:
 *   Step 1: unconstrained per-page verbatim plain-text OCR (1 image at a time, no JSON grammar).
 *   Step 2: the same fast extractive line-ID text structuring on the stitched transcription.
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
import {
  buildNumberedSource,
  expandLineIdsToProcedure,
  joinTranscribedPages,
  splitSourceLines,
} from './extractive-lines';
import { ImportError } from './gemini-http';
import { parseStructuredRecipe } from './mapper';
import type { ExtractedRecipe } from './schema';

const DEFAULT_MAX_TEXT_CHARS = 9000;
const MIN_TEXT_CHARS = 1200;
const MAX_OCR_PAGE_CHARS = 12_000;
const DISH_PHOTO_MARKER = '[DISH_PHOTO]';

export interface PromptApiExtractRequest {
  text?: string;
  images?: Blob[];
  hasExplicitDishPhoto?: boolean;
  existingEquipment?: string[];
  signal?: AbortSignal;
  onStage?: (label: string) => void;
}

export const WEB_PROMPT_API_OCR_SYSTEM_PROMPT = `Transcribe EVERY word from this recipe page verbatim in reading order (title, yield, all ingredients, all directions, and notes). Do NOT summarize, shorten, or omit any text. Output plain text only with no commentary. If the photo shows only a finished dish with no recipe text, output only: ${DISH_PHOTO_MARKER}`;

export const WEB_PROMPT_API_SYSTEM_PROMPT = `Structure the numbered recipe text into Mize mise-en-place JSON:
{"isRecipe":bool,"name":str,"source":str,"yieldText":str,"difficulty":"easy"|"medium"|"hard","equipment":[str],"groups":[{"title":str,"ingredients":[str],"procedureLineIds":[int],"activeMinutes":int,"inactiveMinutes":int,"restMinutes":int}]}
If not a recipe, return {"isRecipe":false,"name":"","source":"","yieldText":"","difficulty":"easy","equipment":[],"groups":[]}.
Rules:
- Source lines are prefixed [1], [2], etc. Put the exact 1-based instruction line numbers in procedureLineIds in cooking order. Include EVERY direction line (never skip steps); omit titles, ingredient-only lines, and intro/story prose.
- Group into 1–5 logical culinary phases (not numbered Step 1/2/3), pairing each distinct ingredient set with all procedureLineIds for that component. Only use ingredients:[] for a standalone break (chilling, final baking, resting).
- Put each ingredient only in the phase where it is first used; split divided ingredients into exact amounts per phase.
- Set integer activeMinutes, inactiveMinutes, and restMinutes per phase (0 if none), allocating realistic prep time to match stated totals.
- Start yieldText with a number ("4 servings"). Set source to URL/author/book if stated else "". Normalize equipment to short singular sentence-case names ("Saucepan", "Cast-iron skillet").`;

export function buildPromptApiRecipeSchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      isRecipe: { type: 'boolean' },
      name: { type: 'string' },
      source: { type: 'string' },
      yieldText: { type: 'string' },
      difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
      equipment: { type: 'array', items: { type: 'string' } },
      groups: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string' },
            ingredients: { type: 'array', items: { type: 'string' } },
            procedureLineIds: { type: 'array', items: { type: 'integer' } },
            activeMinutes: { type: 'integer' },
            inactiveMinutes: { type: 'integer' },
            restMinutes: { type: 'integer' },
          },
          required: [
            'title',
            'ingredients',
            'procedureLineIds',
            'activeMinutes',
            'inactiveMinutes',
            'restMinutes',
          ],
        },
      },
    },
    required: [
      'isRecipe',
      'name',
      'source',
      'yieldText',
      'difficulty',
      'equipment',
      'groups',
    ],
  };
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function formatEquipmentHint(existingEquipment?: string[]): string {
  if (!existingEquipment || existingEquipment.length === 0) return '';
  return `\nExisting cookbook equipment names (reuse exact spellings when applicable): ${existingEquipment.slice(0, 40).join(', ')}`;
}

function buildNumberedPrompt(
  lines: readonly string[],
  existingEquipment: string[] | undefined,
  maxChars: number,
): string {
  const budget = Math.max(MIN_TEXT_CHARS, Math.floor(maxChars));
  const hint = formatEquipmentHint(existingEquipment);
  const prefix = `Structure this recipe:${hint}\n\n`;
  const remaining = Math.max(400, budget - prefix.length);
  return `${prefix}${buildNumberedSource(lines, remaining)}`;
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

async function transcribeScanPages(
  images: Blob[],
  hasExplicitDishPhoto: boolean,
  signal?: AbortSignal,
  onStage?: (label: string) => void,
): Promise<{ combinedText: string; detectedDishPhotoIndex?: number }> {
  const pageTexts: string[] = [];
  let detectedDishPhotoIndex: number | undefined;

  for (let i = 0; i < images.length; i++) {
    onStage?.(
      images.length > 1
        ? `Reading page ${i + 1} of ${images.length}…`
        : 'Reading page…',
    );
    const raw = await runTextPrompt({
      modality: 'multimodal',
      systemPrompt: WEB_PROMPT_API_OCR_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              value: `Transcribe every word from recipe page ${i + 1} of ${images.length}.`,
            },
            { type: 'image', value: images[i] },
          ],
        },
      ],
      signal,
      requireAvailable: true,
      maxOutputChars: MAX_OCR_PAGE_CHARS,
    });

    const trimmed = raw.trim();
    if (trimmed === DISH_PHOTO_MARKER) {
      if (!hasExplicitDishPhoto && detectedDishPhotoIndex === undefined) {
        detectedDishPhotoIndex = i;
      }
      continue;
    }
    if (trimmed) pageTexts.push(trimmed);
  }

  return {
    combinedText: joinTranscribedPages(pageTexts),
    detectedDishPhotoIndex,
  };
}

function hydrateExtractivePayload(
  decoded: Record<string, unknown>,
  sourceLines: readonly string[],
): string {
  const rawGroups = Array.isArray(decoded.groups) ? decoded.groups : [];
  const hydratedGroups = rawGroups.map((group) => {
    if (typeof group !== 'object' || group === null || Array.isArray(group)) {
      return group;
    }
    const rec = group as Record<string, unknown>;
    const ids = Array.isArray(rec.procedureLineIds)
      ? rec.procedureLineIds
      : [];
    const procedureLines = expandLineIdsToProcedure(ids, sourceLines);
    return {
      ...rec,
      procedureLines,
    };
  });

  return JSON.stringify({ ...decoded, groups: hydratedGroups });
}

export async function extractRecipeWithPromptApi(
  req: PromptApiExtractRequest,
): Promise<ExtractedRecipe> {
  const images = req.images ?? [];
  const trimmedText = req.text?.trim() ?? '';
  const isScan = images.length > 0;

  if (!isScan && !trimmedText) {
    throw new ImportError(
      'not_a_recipe',
      'Paste recipe text or attach a photo first.',
    );
  }

  let recipeSourceText = trimmedText;
  let detectedDishPhotoIndex: number | undefined;

  if (isScan) {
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

  const sourceLines = splitSourceLines(recipeSourceText);
  if (sourceLines.length === 0) {
    throw new ImportError(
      'not_a_recipe',
      'No recipe found. Try clearer pages or recipe text.',
    );
  }

  const schema = buildPromptApiRecipeSchema();

  let rawOutput: string;
  try {
    rawOutput = await runStructuredPrompt({
      modality: 'text',
      systemPrompt: WEB_PROMPT_API_SYSTEM_PROMPT,
      userPrompt: buildNumberedPrompt(
        sourceLines,
        req.existingEquipment,
        DEFAULT_MAX_TEXT_CHARS,
      ),
      schema,
      omitResponseConstraintInput: true,
      signal: req.signal,
      requireAvailable: true,
      shrinkPrompt: (ratio) =>
        buildNumberedPrompt(
          sourceLines,
          req.existingEquipment,
          Math.floor(DEFAULT_MAX_TEXT_CHARS * ratio),
        ),
    });
  } catch (err) {
    mapPromptApiError(err, isScan, req.signal);
  }

  const cleanJson = stripJsonFences(rawOutput);
  let decoded: unknown;
  try {
    decoded = JSON.parse(cleanJson);
  } catch {
    throw new ImportError('invalid_response', 'Could not read a valid recipe.');
  }

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    Array.isArray(decoded)
  ) {
    throw new ImportError('invalid_response', 'Could not read a valid recipe.');
  }

  const record = decoded as Record<string, unknown>;
  if (record.isRecipe === false) {
    throw new ImportError(
      'not_a_recipe',
      'No recipe found. Try clearer pages or recipe text.',
    );
  }

  const recipe = parseStructuredRecipe(
    hydrateExtractivePayload(record, sourceLines),
  );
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
