/**
 * Prompt templates, standard JSON Schemas (`responseConstraint`), and prompt
 * formatting utilities for Chrome on-device Prompt API (`LanguageModel`) recipe
 * extraction (`prompt-api-import.ts`).
 */
import type { ParsedIngredientItem } from './prompt-api-blocks';

export const DISH_PHOTO_MARKER = '[DISH_PHOTO]';
export const DEFAULT_MAX_TEXT_CHARS = 9000;
const MIN_TEXT_CHARS = 1200;

export const WEB_PROMPT_API_OCR_SYSTEM_PROMPT = `Transcribe EVERY word, number, and fraction visibly printed in this recipe image verbatim from top to bottom. Copy exact fractions (¼, ½, ¾, ⅓, ⅔, 1½, 3¼) and measurements without changing or guessing them. Preserve headings and paragraph breaks. ONLY transcribe text visibly printed in the image—NEVER invent, guess, or complete ingredients or steps that are not printed. Do NOT summarize, skip, repeat, or add commentary. If the image shows only a finished dish photo or blank space with no recipe text, output only: ${DISH_PHOTO_MARKER}`;

export const WEB_PROMPT_API_TEXT_BASE_SYSTEM_PROMPT = `You are an accurate culinary recipe parser for Mize. Follow every instruction strictly and return valid JSON only.`;

export const WEB_PROMPT_API_SYSTEM_PROMPT = `Extract the recipe into Mize mise-en-place JSON:
{"isRecipe":bool,"name":str,"source":str,"yieldText":str,"difficulty":"easy"|"medium"|"hard","equipment":[str],"groups":[{"title":str,"ingredients":[str],"procedureLines":[str],"activeMinutes":int,"inactiveMinutes":int,"restMinutes":int}]}
If not a recipe, return {"isRecipe":false,"name":"","source":"","yieldText":"","difficulty":"easy","equipment":[],"groups":[]}.
Rules:
- Group into 1–4 logical culinary phases (not numbered Step 1/2/3). Copy EVERY ingredient with its exact quantity, unit, and prep note.
- Do NOT summarize, condense, or omit cooking instructions. Preserve every technique, temperature, time, visual cue, and storage note verbatim.
- Start yieldText with a number ("4 servings"). Set source to URL/author/book if stated else "". List up to 8 equipment items in short singular sentence case.`;

export const METADATA_TIMES_SYSTEM_PROMPT = `Extract the recipe's metadata, equipment, and timing for each listed culinary phase into JSON:
{"isRecipe":bool,"name":str,"source":str,"yieldText":str,"difficulty":"easy"|"medium"|"hard","equipment":[str],"phaseTimes":[{"title":str,"activeMinutes":int,"inactiveMinutes":int,"restMinutes":int}]}
If not a recipe, return {"isRecipe":false,"name":"","source":"","yieldText":"","difficulty":"easy","equipment":[],"phaseTimes":[]}.
Rules:
- Return one entry in phaseTimes for EACH listed phase in exact order (you may refine a short title using the recipe's heading, while keeping the exact same count and order).
- Start yieldText with a number matching the stated serving yield ("4 servings", "12 rolls"). Set source to URL/author/book if stated else "".
- List up to 8 kitchen tools/equipment ACTUALLY mentioned or directly used in this recipe, in short singular sentence case. Never invent unmentioned tools and never list food ingredients as equipment.
- Set realistic integer activeMinutes, inactiveMinutes, and restMinutes per phase (0 if none).`;

export const OUTLINE_SYSTEM_PROMPT = `Extract ONLY the recipe's metadata, equipment, and ordered culinary phase titles (with times) into JSON:
{"isRecipe":bool,"name":str,"source":str,"yieldText":str,"difficulty":"easy"|"medium"|"hard","equipment":[str],"groups":[{"title":str,"activeMinutes":int,"inactiveMinutes":int,"restMinutes":int}]}
If not a recipe, return {"isRecipe":false,"name":"","source":"","yieldText":"","difficulty":"easy","equipment":[],"groups":[]}.
Rules:
- Organize the cooking directions into 1–4 logical culinary phases in chronological order (never "Step 1/2/3" and never "Ingredients"). Do NOT invent extra empty phases.
- Start yieldText with a number matching the stated serving yield ("24 cookies", "4 servings"). Set source if stated else "".
- List up to 8 key kitchen tools/equipment in short singular sentence case ("Saucepan", "Whisk").
- Set realistic integer activeMinutes, inactiveMinutes, and restMinutes per phase (0 if none).`;

export const CLASSIFY_INGREDIENTS_SYSTEM_PROMPT = `Assign each numbered ingredient [I1..Im] to the EXACT culinary phase where it is first used (or "skip" only if the line is not an edible ingredient).
Rules:
- Read the PHASE DIRECTIONS carefully and match each ingredient to the phase whose directions actually prepare or use that specific item.
- Check EVERY phase in the list: if a phase exists specifically to prepare an optional or standalone component (e.g. "Herb Oil (Optional)", "Toasted Nuts (Optional)"), assign the matching optional ingredient line to THAT phase so it is not left empty!
- If the same food appears twice (e.g. a measured amount in one phase and a separate piece or optional item in another), assign each line to the specific phase whose directions use it.
- Finishing garnishes belong to the final assembly/serving phase.`;

export const ORDER_PAGES_SYSTEM_PROMPT = `These recipe pages were uploaded in arbitrary order. Determine their true chronological reading order from first page to last page.
Rules:
- Use clues such as: recipe title and ingredient list (usually first), numbered steps (1 before 2 before 3), mid-sentence breaks where one page ends without punctuation and the next begins lowercase, and finishing/serving steps or final yield (usually last).
- Assign each position pos1..posN to a DISTINCT page ID (P1..PN), using every page ID exactly once.`;

export const CLASSIFY_BOTH_SYSTEM_PROMPT = `Assign each numbered ingredient [I1..Im] and each numbered paragraph [D1..Dn] to its matching culinary phase (or "skip").
Rules:
- Ingredients [I1..Im]: assign EVERY ingredient to the exact phase where it is first used. Only use "skip" if a line is not an edible ingredient.
- Paragraphs [D1..Dn]: use "skip" ONLY for the recipe title, an author intro/headnote before cooking starts, a lone heading ("Directions:"), or a final yield line ("Makes 16 servings").
- Assign EVERY cooking instruction paragraph in strict chronological order from D1 to Dn without jumping backwards to an earlier phase.`;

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
  return { type: 'object', additionalProperties: false, properties, required };
}

export function buildPhaseListSchema(
  listKey: 'phaseTimes' | 'groups',
): Record<string, unknown> {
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
      [listKey]: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string' },
            activeMinutes: { type: 'integer', minimum: 0 },
            inactiveMinutes: { type: 'integer', minimum: 0 },
            restMinutes: { type: 'integer', minimum: 0 },
          },
          required: ['title', 'activeMinutes', 'inactiveMinutes', 'restMinutes'],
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
      listKey,
    ],
  };
}

export function buildEnumMapSchema(
  keys: readonly string[],
  enumValues: readonly string[],
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const key of keys) {
    properties[key] = { type: 'string', enum: enumValues };
  }
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: [...keys],
  };
}

/**
 * Normalizes phase titles to clean ASCII-safe enum tokens so Chrome's JSON
 * Schema grammar compiler never fails on parentheses or punctuation.
 */
export function sanitizeEnumTitles(titles: readonly string[]): {
  cleanTitles: string[];
  enumToIndex: Map<string, number>;
} {
  const cleanTitles: string[] = [];
  const enumToIndex = new Map<string, number>();
  titles.forEach((raw, idx) => {
    const base =
      raw
        .replace(/[^A-Za-z0-9 &/-]/g, '')
        .replace(/\s+/g, ' ')
        .trim() || `Phase ${idx + 1}`;
    const unique = enumToIndex.has(base) ? `${base} ${idx + 1}` : base;
    cleanTitles.push(unique);
    enumToIndex.set(unique, idx);
  });
  return { cleanTitles, enumToIndex };
}

export function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

export function formatEquipmentHint(existingEquipment?: string[]): string {
  if (!existingEquipment || existingEquipment.length === 0) return '';
  return `\nExisting cookbook equipment names (reuse exact spellings when applicable): ${existingEquipment.slice(0, 40).join(', ')}`;
}

export function clipPromptBody(
  prefix: string,
  body: string,
  maxChars: number,
): string {
  const budget = Math.max(MIN_TEXT_CHARS, Math.floor(maxChars));
  const remaining = Math.max(400, budget - prefix.length);
  const clipped =
    body.length > remaining ? `${body.slice(0, remaining - 1)}…` : body;
  return `${prefix}${clipped}`;
}

/**
 * Replaces ASCII straight double quotes with typographic right double quotes so
 * Chrome's `responseConstraint` JSON grammar never terminates strings early on
 * quoted recipe phrases (e.g. `"breather"` hole or `10"` skillet).
 */
export function sanitizeForJsonPrompt(text: string): string {
  return text.replace(/"/g, '”');
}

export function stripLeadingSectionLabel(text: string): string {
  return text
    .replace(/^\d+[.)]\s+/, '')
    .replace(
      /^(?:FOR THE [^:]{2,45}|TO (?:COMPLETE|SERVE|ASSEMBLE|FINISH|GARNISH|PLATE)|[A-Z][A-Z\s()&-]{2,40}):\s*/i,
      '',
    )
    .trim();
}

export function toTitleCase(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  return cleaned
    .split(' ')
    .map((word) => {
      if (word.startsWith('(') && word.length > 1) {
        return `(${word.charAt(1).toUpperCase()}${word.slice(2).toLowerCase()}`;
      }
      const lower = word.toLowerCase();
      if (/^(?:and|or|of|the|in|for|with|a|an)$/.test(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ')
    .replace(/^[a-z]/, (c) => c.toUpperCase());
}

export function formatIngredientListForClassify(
  items: readonly ParsedIngredientItem[],
): string {
  const lines: string[] = [];
  items.forEach((it, idx) => {
    if (it.headingBefore) lines.push(`--- ${it.headingBefore} ---`);
    lines.push(`[I${idx + 1}] ${it.text}`);
  });
  return lines.join('\n');
}
