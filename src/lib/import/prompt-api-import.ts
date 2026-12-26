/**
 * Web-app on-device Prompt API (`LanguageModel`) recipe extractor.
 * - Text imports run a single compact schema-constrained text call (`omitResponseConstraintInput: true`).
 * - Scan imports run a fast two-step pipeline:
 *   Step 1: unconstrained per-page plain-text OCR (no JSON grammar overhead, 1 image at a time).
 *   Step 2: compact text-only structured JSON grouping on the combined transcription.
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

export const WEB_PROMPT_API_SYSTEM_PROMPT = `Extract the recipe into Mize mise-en-place JSON:
{"isRecipe":bool,"name":str,"source":str,"yieldText":str,"difficulty":"easy"|"medium"|"hard","equipment":[str],"groups":[{"title":str,"ingredients":[str],"procedureLines":[str],"activeMinutes":int,"inactiveMinutes":int,"restMinutes":int}]}
If not a recipe, return {"isRecipe":false,"name":"","source":"","yieldText":"","difficulty":"easy","equipment":[],"groups":[]}.
Rules:
- Group into 1–5 logical culinary phases (not numbered Step 1/2/3), pairing each distinct ingredient set with ALL sequential procedureLines for that component. Only use ingredients:[] for a standalone break (chilling, final baking, resting).
- Do NOT summarize, condense, abbreviate, or omit cooking instructions. Preserve every technique, temperature, time, visual/sensory cue, and make-ahead or storage note faithfully; split long paragraphs into logical sequential lines while keeping the complete directions.
- Put each ingredient only in the phase where it is first used; split divided ingredients into exact amounts per phase.
- Set integer activeMinutes, inactiveMinutes, and restMinutes per phase (0 if none), allocating realistic prep time to match stated totals.
- Start yieldText with a number ("4 servings"). Set source to URL/author/book if stated else "". Normalize equipment to short singular sentence-case names ("Saucepan", "Cast-iron skillet").`;

export function buildPromptApiRecipeSchema(
  includeDishPhotoIndex: boolean,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {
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
          procedureLines: { type: 'array', items: { type: 'string' } },
          activeMinutes: { type: 'integer' },
          inactiveMinutes: { type: 'integer' },
          restMinutes: { type: 'integer' },
        },
        required: [
          'title',
          'ingredients',
          'procedureLines',
          'activeMinutes',
          'inactiveMinutes',
          'restMinutes',
        ],
      },
    },
  };

  const required = [
    'isRecipe',
    'name',
    'source',
    'yieldText',
    'difficulty',
    'equipment',
    'groups',
  ];

  if (includeDishPhotoIndex) {
    properties.dishPhotoIndex = { type: 'integer', minimum: -1 };
    required.push('dishPhotoIndex');
  }

  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required,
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

function buildTextPrompt(
  text: string,
  existingEquipment: string[] | undefined,
  maxChars: number,
): string {
  const budget = Math.max(MIN_TEXT_CHARS, Math.floor(maxChars));
  const hint = formatEquipmentHint(existingEquipment);
  const prefix = `Extract this recipe:${hint}\n\n`;
  const remaining = Math.max(400, budget - prefix.length);
  const body =
    text.length > remaining ? `${text.slice(0, remaining - 1)}…` : text;
  return `${prefix}${body}`;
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
              value: `Transcribe recipe page ${i + 1} of ${images.length}.`,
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

  let combinedText = '';
  for (const page of pageTexts) {
    if (!combinedText) {
      combinedText = page;
    } else if (!/[.!?:)"”’\]]$/.test(combinedText)) {
      combinedText = `${combinedText} ${page}`;
    } else {
      combinedText = `${combinedText}\n\n${page}`;
    }
  }

  return {
    combinedText,
    detectedDishPhotoIndex,
  };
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

  const schema = buildPromptApiRecipeSchema(false);

  let rawOutput: string;
  try {
    rawOutput = await runStructuredPrompt({
      modality: 'text',
      systemPrompt: WEB_PROMPT_API_SYSTEM_PROMPT,
      userPrompt: buildTextPrompt(
        recipeSourceText,
        req.existingEquipment,
        DEFAULT_MAX_TEXT_CHARS,
      ),
      schema,
      omitResponseConstraintInput: true,
      signal: req.signal,
      requireAvailable: true,
      shrinkPrompt: (ratio) =>
        buildTextPrompt(
          recipeSourceText,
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
    typeof decoded === 'object' &&
    decoded !== null &&
    (decoded as Record<string, unknown>).isRecipe === false
  ) {
    throw new ImportError(
      'not_a_recipe',
      'No recipe found. Try clearer pages or recipe text.',
    );
  }

  const recipe = parseStructuredRecipe(cleanJson);
  if (!recipe) {
    throw new ImportError('invalid_response', 'Could not read a valid recipe.');
  }
  if (detectedDishPhotoIndex !== undefined && recipe.dishPhotoIndex === undefined) {
    recipe.dishPhotoIndex = detectedDishPhotoIndex;
  }
  return recipe;
}
