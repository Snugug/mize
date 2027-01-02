/**
 * Structured JSON decoder and deterministic mapper from Gemini's schema-enforced
 * recipe payload into Mize editor fields via existing NLP parsers.
 */
import {
  parseIngredientLine,
  parseProcedureTimes,
  parseYieldString,
} from '$lib/nlp';
import { emptyGroup } from '$lib/recipe/group';
import type { Difficulty, GroupTimes, RecipeGroup, TimeSpan } from '$lib/types';
import type {
  ExtractedGroup,
  ExtractedRecipe,
  ImportedRecipeFields,
} from './schema';

const VALID_DIFFICULTIES = new Set<Difficulty>(['easy', 'medium', 'hard']);
const LEADING_YIELD_PREFIX_RE =
  /^(?:yields?|yield:|serves|servings?:|makes|for|about|approx\.?|approximately)\s+/i;
const STARTS_WITH_NUMBER_RE =
  /^\d+(?:\.\d+)?(?:\s*(?:–|—|-|\bto\b)\s*\d+(?:\.\d+)?)?\b/i;
const EQUIP_LEADING_MODIFIERS_RE =
  /^(?:(?:a|an|the|extra[-\s]?large|large|medium[-\s]?sized|medium|small|mini|big|deep|shallow|heavy[-\s]?bottomed|heavy[-\s]?duty|heavy|wide|tall|rimmed|wire|electric|handheld|metal|wooden|plastic|glass|ceramic|stainless[-\s]?steel)\s+|\d+(?:\.\d+)?(?:[-\s]?(?:inch|in\.?|qt\.?|quart|liter|l|cup|lb)\b\s*)+)+/i;
const EQUIP_PARENS_RE = /\([^)]*\)/g;
const EQUIP_ALT_SPLIT_RE = /\s+(?:or|\/)\s+/i;

/**
 * Normalize an equipment string into a concise, sentence-case canonical tag
 * for consistent Library filter chips (e.g. "deep colander" -> "Colander").
 */
export function normalizeEquipmentItems(rawItems: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of rawItems) {
    for (const part of raw.split(EQUIP_ALT_SPLIT_RE)) {
      let clean = part
        .replace(EQUIP_PARENS_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      clean = clean.replace(EQUIP_LEADING_MODIFIERS_RE, '').trim();
      if (!clean) continue;

      const sentence =
        clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
      const key = sentence.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(sentence);
      }
    }
  }

  return out;
}

const MAX_EXTRACTED_GROUPS = 50;
const MAX_INGREDIENTS_PER_GROUP = 100;
const MAX_STEPS_PER_GROUP = 100;
const MAX_EQUIPMENT_ITEMS = 50;
const MAX_NAME_CHARS = 300;
const MAX_SOURCE_CHARS = 2048;
const MAX_YIELD_CHARS = 120;
const MAX_EQUIPMENT_ITEM_CHARS = 120;
const MAX_GROUP_TITLE_CHARS = 200;
const MAX_INGREDIENT_CHARS = 500;
const MAX_STEP_CHARS = 2000;
export const MAX_PHASE_MINUTES = 14_400;

const ASCII_CONTROL_RE = new RegExp(
  '[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]',
  'g',
);

function cleanBoundedText(raw: string, maxLen: number): string {
  return raw.replace(ASCII_CONTROL_RE, '').trim().slice(0, maxLen);
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function asStringArray(
  val: unknown,
  maxItems: number,
  maxItemChars: number,
): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (out.length >= maxItems) break;
    if (typeof item !== 'string') continue;
    const cleaned = cleanBoundedText(item, maxItemChars);
    if (cleaned.length > 0) out.push(cleaned);
  }
  return out;
}

function asNonNegativeMinutes(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return 0;
  return Math.min(MAX_PHASE_MINUTES, Math.round(val));
}

/**
 * Decode Gemini's schema-constrained `application/json` response string.
 */
export function parseStructuredRecipe(rawJson: string): ExtractedRecipe | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.groups)) return null;

  const groups: ExtractedGroup[] = [];
  for (const g of parsed.groups) {
    if (groups.length >= MAX_EXTRACTED_GROUPS) break;
    if (!isRecord(g)) continue;
    const title =
      typeof g.title === 'string'
        ? cleanBoundedText(g.title, MAX_GROUP_TITLE_CHARS)
        : '';
    const ingredients = asStringArray(
      g.ingredients,
      MAX_INGREDIENTS_PER_GROUP,
      MAX_INGREDIENT_CHARS,
    );
    const procedureLines = asStringArray(
      g.procedureLines,
      MAX_STEPS_PER_GROUP,
      MAX_STEP_CHARS,
    );
    if (ingredients.length === 0 && procedureLines.length === 0) continue;
    groups.push({
      title,
      ingredients,
      procedureLines,
      activeMinutes: asNonNegativeMinutes(g.activeMinutes),
      inactiveMinutes: asNonNegativeMinutes(g.inactiveMinutes),
      restMinutes: asNonNegativeMinutes(g.restMinutes),
    });
  }
  if (groups.length === 0) return null;

  const rawDiff =
    typeof parsed.difficulty === 'string'
      ? parsed.difficulty.trim().toLowerCase()
      : '';
  const difficulty: Difficulty = VALID_DIFFICULTIES.has(rawDiff as Difficulty)
    ? (rawDiff as Difficulty)
    : 'medium';

  const dishPhotoIndex =
    typeof parsed.dishPhotoIndex === 'number' &&
    Number.isInteger(parsed.dishPhotoIndex) &&
    parsed.dishPhotoIndex >= 0
      ? parsed.dishPhotoIndex
      : undefined;

  return {
    name:
      typeof parsed.name === 'string'
        ? cleanBoundedText(parsed.name, MAX_NAME_CHARS)
        : '',
    source:
      typeof parsed.source === 'string'
        ? cleanBoundedText(parsed.source, MAX_SOURCE_CHARS)
        : '',
    yieldText:
      typeof parsed.yieldText === 'string'
        ? cleanBoundedText(parsed.yieldText, MAX_YIELD_CHARS)
        : '',
    difficulty,
    equipment: asStringArray(
      parsed.equipment,
      MAX_EQUIPMENT_ITEMS,
      MAX_EQUIPMENT_ITEM_CHARS,
    ),
    ...(dishPhotoIndex !== undefined ? { dishPhotoIndex } : {}),
    groups,
  };
}

/**
 * Normalize yield strings like "Serves 6" or "Makes 12 cookies" so parseYieldString
 * produces clean structured YieldSpecs instead of falling back to "4 Serves 6".
 */
export function normalizeYieldInput(raw?: string): string {
  if (!raw) return '4 servings';
  let cleaned = cleanBoundedText(raw, MAX_YIELD_CHARS);
  while (LEADING_YIELD_PREFIX_RE.test(cleaned)) {
    cleaned = cleaned.replace(LEADING_YIELD_PREFIX_RE, '').trim();
  }
  if (!STARTS_WITH_NUMBER_RE.test(cleaned)) {
    return '4 servings';
  }
  const spec = parseYieldString(cleaned);
  return spec.max !== undefined
    ? `${spec.min}–${spec.max} ${spec.unit}`
    : `${spec.min} ${spec.unit}`;
}

function fitsWithinSpan(minutes: number, span?: TimeSpan): boolean {
  if (!span) return false;
  const max = span.maxMinutes ?? span.minMinutes;
  return minutes >= span.minMinutes && minutes <= max;
}

/**
 * Reconcile deterministic prose-parsed times with Gemini's per-phase estimates.
 * Preserves richer prose ranges (e.g. "45–55 min") when Gemini's estimate falls within them,
 * and records allocated prep/unmentioned times as editable manual fields so total recipe time
 * is never dropped.
 */
export function reconcileGroupTimes(
  procedure: string,
  extracted: Pick<
    ExtractedGroup,
    'activeMinutes' | 'inactiveMinutes' | 'restMinutes'
  >,
): GroupTimes {
  const prose = parseProcedureTimes(procedure);
  const estimate: Record<'active' | 'inactive' | 'rest', number> = {
    active: asNonNegativeMinutes(extracted.activeMinutes),
    inactive: asNonNegativeMinutes(extracted.inactiveMinutes),
    rest: asNonNegativeMinutes(extracted.restMinutes),
  };

  const times: GroupTimes = {};
  const manualFields: NonNullable<GroupTimes['manualFields']> = {};
  let hasManual = false;

  for (const kind of ['active', 'inactive', 'rest'] as const) {
    const est = estimate[kind];
    const parsed = prose[kind];

    if (est > 0) {
      if (fitsWithinSpan(est, parsed)) {
        times[kind] = parsed;
      } else {
        times[kind] = { minMinutes: est };
        manualFields[kind] = true;
        hasManual = true;
      }
    } else if (parsed) {
      times[kind] = parsed;
    }
  }

  if (hasManual) {
    times.manualFields = manualFields;
  }
  return times;
}

function isHttpUrl(value: string): boolean {
  if (!value || !URL.canParse(value)) return false;
  const { protocol } = new URL(value);
  return protocol === 'http:' || protocol === 'https:';
}

/**
 * Map a schema-enforced ExtractedRecipe into Mize RecipeEditorController fields
 * using Mize's existing deterministic ingredient, time, and yield NLP parsers.
 */
export function mapExtractedToEditorInput(
  extracted: ExtractedRecipe,
  fallbackSource = '',
): ImportedRecipeFields {
  const name =
    cleanBoundedText(extracted.name || '', MAX_NAME_CHARS) || 'Untitled Recipe';
  const trimmedFallback = cleanBoundedText(fallbackSource, MAX_SOURCE_CHARS);
  const cleanedExtractedSource = cleanBoundedText(
    extracted.source || '',
    MAX_SOURCE_CHARS,
  );
  // Pin canonical fetched/scraped URL so prompt-injected LLM output can never spoof source links.
  const source = isHttpUrl(trimmedFallback)
    ? trimmedFallback
    : cleanedExtractedSource || trimmedFallback;
  const yieldInput = normalizeYieldInput(extracted.yieldText);
  const difficulty: Difficulty = VALID_DIFFICULTIES.has(extracted.difficulty)
    ? extracted.difficulty
    : 'medium';

  const uniqueEquip = normalizeEquipmentItems(
    extracted.equipment
      .slice(0, MAX_EQUIPMENT_ITEMS)
      .map((item) => cleanBoundedText(item, MAX_EQUIPMENT_ITEM_CHARS)),
  );

  const groups: RecipeGroup[] = [];
  for (const g of extracted.groups.slice(0, MAX_EXTRACTED_GROUPS)) {
    const title = cleanBoundedText(g.title || '', MAX_GROUP_TITLE_CHARS);
    const ingredients = g.ingredients
      .slice(0, MAX_INGREDIENTS_PER_GROUP)
      .map((line) => parseIngredientLine(cleanBoundedText(line, MAX_INGREDIENT_CHARS)))
      .filter((item) => item.raw.length > 0 && item.name.length > 0);
    const procedure = g.procedureLines
      .slice(0, MAX_STEPS_PER_GROUP)
      .map((line) => cleanBoundedText(line, MAX_STEP_CHARS))
      .filter(Boolean)
      .join('\n')
      .trim();
    if (ingredients.length === 0 && !procedure) continue;

    groups.push({
      id: crypto.randomUUID(),
      ...(title ? { title } : {}),
      ingredients,
      procedure,
      times: reconcileGroupTimes(procedure, g),
    });
  }

  return {
    name,
    source,
    yieldInput,
    difficulty,
    equipmentInput: uniqueEquip.join(', '),
    groups: groups.length > 0 ? groups : [emptyGroup()],
  };
}
