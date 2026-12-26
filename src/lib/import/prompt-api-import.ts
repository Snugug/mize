/**
 * Web-app on-device Prompt API (`LanguageModel`) recipe extractor for pasted Text
 * and multimodal Scan pages, reusing Mize's deterministic structured recipe decoder.
 */
import {
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiUnavailableError,
  runStructuredPrompt,
} from '$lib/ai/prompt-api';
import { isAbortError } from '$lib/ai/prompt-api-budget';
import { ImportError } from './gemini-http';
import { parseStructuredRecipe } from './mapper';
import type { ExtractedRecipe } from './schema';

const DEFAULT_MAX_TEXT_CHARS = 9000;
const MIN_TEXT_CHARS = 1200;

export interface PromptApiExtractRequest {
  text?: string;
  images?: Blob[];
  hasExplicitDishPhoto?: boolean;
  existingEquipment?: string[];
  signal?: AbortSignal;
}

export const WEB_PROMPT_API_SYSTEM_PROMPT = `Extract the provided recipe (from pasted text or recipe page photos) into Mize's grouped mise-en-place JSON format.

If the input does NOT contain a cooking or baking recipe, return {"isRecipe":false,"name":"","source":"","yieldText":"","difficulty":"easy","equipment":[],"groups":[]} (and "dishPhotoIndex":-1 if requested by schema).

How Mize groups work (CRITICAL):
- Do NOT mirror numbered Step 1 / Step 2 / Step 3 micro-steps one-to-one.
- Organize into 1–5 logical culinary PHASES, pairing each distinct set of ingredients with ALL sequential procedureLines needed to reach that milestone.
- Avoid empty ingredients: [] groups unless a standalone phase has a major timing/temperature break (chilling, final baking, resting).
- Inside each phase, write crisp sequential action lines (one action per line) preserving all times, temperatures, visual cues, and make-ahead notes.

Ingredients:
- List each ingredient only in the phase where it is first added or used. Never invent or duplicate ingredients.
- Split divided ingredients into the specific amounts used per phase, keeping quantities, units, names, and prep notes.

Timing:
- Populate integer activeMinutes (hands-on work), inactiveMinutes (simmering, baking, chilling, proofing), and restMinutes (resting, cooling). Use 0 if none.
- Allocate realistic hands-on prep time and reconcile totals with any stated Prep/Cook/Total time.

Metadata:
- Format yieldText starting with a number (e.g. "4 servings", "12 cookies").
- Record source URL, author, or cookbook name if stated; otherwise "".
- Normalize equipment to short, singular, sentence-case names without generic size/filler adjectives (e.g. "Saucepan", "Cast-iron skillet").
- If dishPhotoIndex is in the schema: set it to the 0-based index of an attached photo primarily showing the finished dish (not a recipe page); otherwise set dishPhotoIndex to -1.`;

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

function buildScanMessages(
  images: Blob[],
  existingEquipment?: string[],
): LanguageModelMessage[] {
  const content: LanguageModelContentPart[] = [
    {
      type: 'text',
      value: `Extract the recipe shown in these photo(s).${formatEquipmentHint(existingEquipment)}`,
    },
  ];

  for (let i = 0; i < images.length; i++) {
    content.push({ type: 'text', value: `Photo ${i}:` });
    content.push({ type: 'image', value: images[i] });
  }

  return [{ role: 'user', content }];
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

  const includeDishPhotoIndex = isScan && !req.hasExplicitDishPhoto;
  const schema = buildPromptApiRecipeSchema(includeDishPhotoIndex);

  let rawOutput: string;
  try {
    rawOutput = isScan
      ? await runStructuredPrompt({
          modality: 'multimodal',
          systemPrompt: WEB_PROMPT_API_SYSTEM_PROMPT,
          messages: buildScanMessages(images, req.existingEquipment),
          schema,
          signal: req.signal,
          requireAvailable: true,
        })
      : await runStructuredPrompt({
          modality: 'text',
          systemPrompt: WEB_PROMPT_API_SYSTEM_PROMPT,
          userPrompt: buildTextPrompt(
            trimmedText,
            req.existingEquipment,
            DEFAULT_MAX_TEXT_CHARS,
          ),
          schema,
          signal: req.signal,
          requireAvailable: true,
          shrinkPrompt: (ratio) =>
            buildTextPrompt(
              trimmedText,
              req.existingEquipment,
              Math.floor(DEFAULT_MAX_TEXT_CHARS * ratio),
            ),
        });
  } catch (err) {
    if (err instanceof PromptApiModelNotReadyError) throw err;
    if (req.signal?.aborted || isAbortError(err)) {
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
    throw new ImportError('invalid_response', 'Could not read a valid recipe.');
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
  return recipe;
}
