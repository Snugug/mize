/**
 * Structured JSON decoder and deterministic mapper from Gemini's schema-enforced
 * recipe payload into Mize editor fields via existing NLP parsers.
 */
import {
  parseIngredientLine,
  parseProcedureTimes,
  parseYieldString,
} from '$lib/nlp';
import { emptyGroup } from '$lib/state/recipe-editor.svelte';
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

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

function asNonNegativeMinutes(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return 0;
  return Math.round(val);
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
    if (!isRecord(g)) continue;
    const title = typeof g.title === 'string' ? g.title.trim() : '';
    const ingredients = asStringArray(g.ingredients);
    const procedureLines = asStringArray(g.procedureLines);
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
    name: typeof parsed.name === 'string' ? parsed.name.trim() : '',
    source: typeof parsed.source === 'string' ? parsed.source.trim() : '',
    yieldText:
      typeof parsed.yieldText === 'string' ? parsed.yieldText.trim() : '',
    difficulty,
    equipment: asStringArray(parsed.equipment),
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
  let cleaned = raw.trim();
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
    active: extracted.activeMinutes,
    inactive: extracted.inactiveMinutes,
    rest: extracted.restMinutes,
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
  const name = extracted.name || 'Untitled Recipe';
  const trimmedFallback = fallbackSource.trim();
  const source = isHttpUrl(trimmedFallback)
    ? isHttpUrl(extracted.source)
      ? extracted.source
      : trimmedFallback
    : extracted.source || trimmedFallback;
  const yieldInput = normalizeYieldInput(extracted.yieldText);
  const difficulty: Difficulty = extracted.difficulty;

  const uniqueEquip = normalizeEquipmentItems(extracted.equipment);

  const groups: RecipeGroup[] = [];
  for (const g of extracted.groups) {
    const ingredients = g.ingredients
      .map((line) => parseIngredientLine(line))
      .filter((item) => item.raw.length > 0 && item.name.length > 0);
    const procedure = g.procedureLines.join('\n').trim();
    if (ingredients.length === 0 && !procedure) continue;

    groups.push({
      id: crypto.randomUUID(),
      ...(g.title ? { title: g.title } : {}),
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
