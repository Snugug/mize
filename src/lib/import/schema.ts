/**
 * Gemini Helium recipe extraction prompt, strict required JSON responseSchema,
 * and intermediate types.
 */
import type { Difficulty, RecipeGroup, RecipeVariant } from '$lib/types';

export interface ExtractedGroup {
  title: string;
  ingredients: string[];
  procedureLines: string[];
  activeMinutes: number;
  inactiveMinutes: number;
  restMinutes: number;
}

export interface ExtractedRecipe {
  name: string;
  source: string;
  yieldText: string;
  difficulty: Difficulty;
  equipment: string[];
  dishPhotoIndex?: number;
  groups: ExtractedGroup[];
}

export interface ImportedRecipeFields {
  name: string;
  source: string;
  yieldInput: string;
  difficulty: Difficulty;
  equipmentInput: string;
  groups: RecipeGroup[];
  variants?: RecipeVariant[];
}

export const SYSTEM_INSTRUCTION = `Extract the provided recipe (from URL, text, and/or photos) into Mize's grouped mise-en-place format.

How Mize groups work (CRITICAL):
- A Mize group is NOT a recipe website's numbered Step 1 / Step 2 / Step 3. Recipe sites split single components into many micro-steps.
- Instead, organize the recipe into logical culinary PHASES (usually 1–4 phases, or more when the recipe has explicit named components), where each phase pairs a distinct set of ingredients with ALL the sequential procedureLines needed to bring those ingredients to a finished sub-component or milestone.
- Merge consecutive source steps that continue transforming the same component without introducing a new set of ingredients—a group should represent a complete prep-to-milestone unit (e.g. prepping and cooking a main component, making a sauce or dressing, or mixing and baking a dough).
- Avoid creating groups with an empty ingredients array [] whenever those steps are continuing the previous phase. Only use ingredients: [] for a genuinely standalone phase with a major timing or temperature break (such as overnight chilling, final baking of an assembled dish, or resting before carving).
- Preserve optional components and standalone sub-components (e.g. an optional herb oil, topping, or sauce) in their own phase rather than dropping or collapsing them.

Fidelity & completeness (CRITICAL):
- Do NOT summarize, condense, shorten, paraphrase away details, or omit cooking instructions, explanations, warnings, or notes.
- Preserve EVERY technique, pan or vessel size and material, heat level, oven rack position, temperature, duration, visual/aroma/texture/doneness cue, tip, substitution, make-ahead note, storage/reheating note, and serving/garnish instruction faithfully from the source.
- Inside each phase, split directions into sequential procedureLines at natural sentence or step boundaries so each line can be checked off while cooking—keep the full original instruction text and detail intact rather than compressing steps into terse bullet summaries.
- When extracting from photos or scans, faithfully capture every visibly printed word, number, fraction (¼, ½, ¾, ⅓, ⅔, 1½, 3¼), measurement, and instruction from top to bottom—never skip lines, condense dense paragraphs, or invent unprinted ingredients or steps.

Ingredient rules:
- Copy EVERY ingredient from the source with its exact quantity, fraction, unit, ingredient name, parenthetical detail, alternative ("or"), and prep note (like "finely chopped", "room temperature", "optional", or "plus more for serving").
- Only list ingredients in a group if they are actually added or used in that group—never invent, drop, duplicate, or placeholder-fill ingredients.
- Assign optional or component-specific ingredients to the phase that prepares them, and finishing garnishes to the final assembly/serving phase.
- Split divided ingredients (e.g. "4 tbsp butter, divided") into the specific amounts used in each phase.

Timing rules (CRITICAL):
- For every group, populate activeMinutes (hands-on work: washing, trimming, chopping, boiling/blanching setup, whisking, puréeing, sautéing), inactiveMinutes (hands-off simmering, baking, roasting, chilling, proofing), and restMinutes (resting, cooling, standing). Use 0 if a category does not apply.
- Include realistic hands-on prep time even when the step text does not state an explicit timer.
- If the source states a Total Time, Prep Time, Active Time, or Cook Time, allocate any unaccounted minutes across the phases where that work happens so the sum of (activeMinutes + inactiveMinutes + restMinutes) across all groups closely matches the recipe's stated total time.
- Preserve every explicit time, temperature, visual cue, and make-ahead note in procedureLines.

Metadata rules:
- Format yieldText starting with a number (e.g. "4 servings", "12 cookies", "4–6 portions").
- When importing from a URL (or when a recipe URL is present in the input), set source to that exact recipe URL—never replace it with an author or site name. Only record an author or cookbook name when no recipe URL is present; otherwise "".
- List only kitchen tools/equipment actually mentioned or directly used in this recipe (never invent unmentioned tools and never list food ingredients as equipment). Normalize equipment to short, canonical, singular, sentence-case names suitable for cookbook filtering: strip generic size/filler adjectives (e.g. "Saucepan" not "large heavy-bottomed saucepan", "Colander" not "deep colander", "Whisk" not "wire whisk"), keep meaningful cookware distinctions (like "Cast-iron skillet" or "Dutch oven"), and split "X or Y" alternatives into separate items rather than one combined string. Reuse existing cookbook equipment names when provided and applicable.
- If attached photos include a photograph primarily showing the finished dish (not a recipe page or text screenshot), set dishPhotoIndex to its 0-based index; otherwise omit dishPhotoIndex.`;

export const EXTRACTED_RECIPE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    name: {
      type: 'STRING',
      description: 'Title of the recipe.',
    },
    source: {
      type: 'STRING',
      description:
        'Canonical recipe URL when importing from a URL or when a URL is present; otherwise author/cookbook name, or empty string.',
    },
    yieldText: {
      type: 'STRING',
      description:
        'Yield starting with a number, e.g. "4 servings" or "12 cookies".',
    },
    difficulty: {
      type: 'STRING',
      enum: ['easy', 'medium', 'hard'],
      description: 'Estimated recipe difficulty.',
    },
    equipment: {
      type: 'ARRAY',
      description:
        'Normalized, short, singular, sentence-case cookware or appliance names actually mentioned or used (no generic size/filler adjectives, unmentioned tools, food ingredients, or "X or Y" strings).',
      items: { type: 'STRING' },
    },
    dishPhotoIndex: {
      type: 'INTEGER',
      description:
        'Optional 0-based index of an attached photo showing primarily the finished dish.',
    },
    groups: {
      type: 'ARRAY',
      minItems: 1,
      description:
        'Logical culinary phases pairing each distinct ingredient set with the full sequence of procedureLines to complete that phase.',
      items: {
        type: 'OBJECT',
        properties: {
          title: {
            type: 'STRING',
            description: 'Short descriptive phase heading, or empty string.',
          },
          ingredients: {
            type: 'ARRAY',
            description:
              'Complete ingredient lines first added/used in this phase with exact quantities, fractions, units, names, and prep notes (never drop, duplicate, or invent ingredients).',
            items: { type: 'STRING' },
          },
          procedureLines: {
            type: 'ARRAY',
            minItems: 1,
            description:
              'Full, faithful sequential instruction lines to complete this phase without summarizing, condensing, or omitting techniques, temperatures, times, visual cues, tips, or make-ahead/storage notes.',
            items: { type: 'STRING' },
          },
          activeMinutes: {
            type: 'INTEGER',
            description:
              'Hands-on active minutes for this phase (including washing, prep, mixing, puréeing). Use 0 if none.',
          },
          inactiveMinutes: {
            type: 'INTEGER',
            description:
              'Hands-off cooking, baking, simmering, chilling, or proofing minutes for this phase. Use 0 if none.',
          },
          restMinutes: {
            type: 'INTEGER',
            description: 'Resting or cooling minutes for this phase. Use 0 if none.',
          },
        },
        propertyOrdering: [
          'title',
          'ingredients',
          'procedureLines',
          'activeMinutes',
          'inactiveMinutes',
          'restMinutes',
        ],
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
  propertyOrdering: [
    'name',
    'source',
    'yieldText',
    'difficulty',
    'equipment',
    'dishPhotoIndex',
    'groups',
  ],
  required: [
    'name',
    'source',
    'yieldText',
    'difficulty',
    'equipment',
    'groups',
  ],
} as const;
