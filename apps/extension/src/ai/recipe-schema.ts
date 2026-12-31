/**
 * Prompt API standard JSON Schema (`responseConstraint`), Mize mise-en-place system prompt,
 * typed errors, and deterministic ungrouped JSON-LD fallback mapper.
 */
import { PromptApiUnavailableError } from '$lib/ai/prompt-api';
import {
  normalizeEquipmentItems,
  normalizeYieldInput,
} from '$lib/import/mapper';
import type { ImportedRecipeFields } from '$lib/import/schema';
import { parseIngredientLine, parseProcedureTimes } from '$lib/nlp';
import { emptyGroup } from '$lib/recipe/group';
import type { RecipeGroup } from '$lib/types';
import type { ScrapedPage } from '$lib/scrape/types';

export { PromptApiUnavailableError };

export class NotARecipeError extends Error {
  constructor(message = 'No recipe found on this page.') {
    super(message);
    this.name = 'NotARecipeError';
  }
}

export const EXTENSION_SYSTEM_PROMPT = `Extract the provided webpage recipe into Mize's grouped mise-en-place JSON format:
{"isRecipe":bool,"name":str,"yieldText":str,"difficulty":"easy"|"medium"|"hard","equipment":[str],"groups":[{"title":str,"ingredients":[str],"procedureLines":[str],"activeMinutes":int,"inactiveMinutes":int,"restMinutes":int}]}

If the page does NOT contain a cooking or baking recipe, return {"isRecipe":false,"name":"","yieldText":"","difficulty":"easy","equipment":[],"groups":[]}.

How Mize groups work (CRITICAL):
- Do NOT mirror a blog's numbered Step 1 / Step 2 / Step 3 one-to-one.
- Organize the recipe into 1–5 logical culinary PHASES, pairing each distinct set of ingredients with ALL sequential procedureLines needed to complete that sub-component or milestone (e.g., Cook Pasta, Make Sauce, Roast Vegetables, Assemble & Bake).
- Avoid empty ingredients: [] groups whenever steps continue the previous component. Only use ingredients: [] for a genuinely standalone phase with a major timing/temperature break (chilling, final baking, resting).
- Inside each phase, split directions into logical sequential procedureLines WITHOUT summarizing, condensing, or omitting details — preserve every technique, explicit time, temperature, visual cue, and make-ahead note faithfully.

Ingredients:
- Place each ingredient only in the phase where it is first added or used. Never invent or drop ingredients.
- Split divided ingredients (e.g. "4 tbsp butter, divided") into the specific amounts used per phase.
- Preserve quantities, fractions, units, names, and prep notes ("finely chopped", "room temperature").

Timing:
- For every phase, provide integer activeMinutes (hands-on prep, chopping, whisking, sautéing), inactiveMinutes (hands-off boiling, baking, simmering, chilling), and restMinutes (resting, cooling). Use 0 if none.
- Allocate realistic hands-on prep time and reconcile group totals with any stated source Prep/Cook/Total time.

Metadata:
- Format yieldText starting with a number (e.g. "4 servings", "12 cookies").
- Normalize equipment to concise singular sentence-case names without generic size/filler adjectives (e.g. "Saucepan", "Cast-iron skillet", "Baking sheet").`;

/**
 * Standard JSON Schema for Chrome Prompt API `responseConstraint`.
 * Deliberately omits Gemini-cloud `propertyOrdering` and omits `minItems: 1` on `groups`/`procedureLines`
 * so `isRecipe: false` can return `groups: []` cleanly without constrained-decoding hallucinations.
 */
export const PROMPT_API_RECIPE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    isRecipe: { type: 'boolean' },
    name: { type: 'string' },
    yieldText: { type: 'string' },
    difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
    equipment: {
      type: 'array',
      items: { type: 'string' },
    },
    groups: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          ingredients: {
            type: 'array',
            items: { type: 'string' },
          },
          procedureLines: {
            type: 'array',
            items: { type: 'string' },
          },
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
  },
  required: [
    'isRecipe',
    'name',
    'yieldText',
    'difficulty',
    'equipment',
    'groups',
  ],
};

/**
 * Deterministic ungrouped fallback when on-device `LanguageModel` is unavailable
 * and structured schema.org recipe metadata was extracted from the page.
 */
export function mapStructuredFallback(scraped: ScrapedPage): ImportedRecipeFields {
  const hint = scraped.structured;
  if (
    !hint ||
    (hint.ingredients.length === 0 && hint.instructions.length === 0)
  ) {
    throw new NotARecipeError('No structured recipe metadata found on this page.');
  }

  const parsedIngredients = hint.ingredients
    .map((line) => parseIngredientLine(line))
    .filter((item) => item.raw.length > 0 && item.name.length > 0);

  const sections =
    hint.instructions.length > 0
      ? hint.instructions
      : [{ steps: ['Combine and prepare ingredients as directed.'] }];

  const groups: RecipeGroup[] = sections.map((sec, idx) => {
    const procedure = sec.steps.join('\n').trim();
    const times = parseProcedureTimes(procedure);
    if (idx === 0 && !times.active && hint.prepMinutes) {
      times.active = { minMinutes: hint.prepMinutes };
      times.manualFields = { ...(times.manualFields ?? {}), active: true };
    }
    if (idx === 0 && !times.inactive && hint.cookMinutes) {
      times.inactive = { minMinutes: hint.cookMinutes };
      times.manualFields = { ...(times.manualFields ?? {}), inactive: true };
    }
    return {
      id: crypto.randomUUID(),
      ...(sec.section ? { title: sec.section } : {}),
      ingredients: idx === 0 ? parsedIngredients : [],
      procedure,
      times,
    };
  });

  return {
    name: hint.name || scraped.title || 'Untitled Recipe',
    source: scraped.url,
    yieldInput: normalizeYieldInput(hint.yieldText),
    difficulty: 'medium',
    equipmentInput: normalizeEquipmentItems(hint.equipment).join(', '),
    groups: groups.length > 0 ? groups : [emptyGroup()],
  };
}
