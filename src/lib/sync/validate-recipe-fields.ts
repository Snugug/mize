/**
 * Defensive leaf-field sanitizers for synced/imported recipes and revision snapshots:
 * equipment, ingredients (preserving `:alt:` alternative IDs), times, makeAhead, yield, difficulty.
 */
import type {
  AmountRange,
  Difficulty,
  GroupTimes,
  IngredientItem,
  MakeAheadSpec,
  TimeSpan,
  YieldSpec,
} from '$lib/types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidIngredientId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 160 &&
    !Object.hasOwn(Object.prototype, value)
  );
}

export function sanitizeEquipmentList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function sanitizeAmountRange(value: unknown): AmountRange | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.min !== 'number' || !Number.isFinite(value.min) || value.min < 0) {
    return undefined;
  }
  const out: AmountRange = { min: value.min };
  if (
    typeof value.max === 'number' &&
    Number.isFinite(value.max) &&
    value.max >= value.min
  ) {
    out.max = value.max;
  }
  return out;
}

export function sanitizeIngredient(
  value: unknown,
  depth = 0,
): IngredientItem | undefined {
  if (!isRecord(value)) return undefined;
  if (
    !isValidIngredientId(value.id) ||
    typeof value.raw !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.canonicalKey !== 'string' ||
    typeof value.scalable !== 'boolean'
  ) {
    return undefined;
  }

  const out: IngredientItem = {
    id: value.id,
    raw: value.raw,
    name: value.name,
    canonicalKey: value.canonicalKey,
    scalable: value.scalable,
  };
  const amount = sanitizeAmountRange(value.amount);
  if (amount) out.amount = amount;
  if (typeof value.unit === 'string' && value.unit.length > 0) {
    out.unit = value.unit;
  }
  if (typeof value.prep === 'string' && value.prep.length > 0) {
    out.prep = value.prep;
  }
  if (depth < 1 && Array.isArray(value.alternatives)) {
    const alts = value.alternatives
      .map((alt) => sanitizeIngredient(alt, depth + 1))
      .filter((a): a is IngredientItem => a !== undefined);
    if (alts.length > 0) out.alternatives = alts;
  }
  return out;
}

function sanitizeTimeSpan(value: unknown): TimeSpan | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.minMinutes !== 'number' ||
    !Number.isFinite(value.minMinutes) ||
    value.minMinutes < 0
  ) {
    return undefined;
  }
  const out: TimeSpan = { minMinutes: value.minMinutes };
  if (
    typeof value.maxMinutes === 'number' &&
    Number.isFinite(value.maxMinutes) &&
    value.maxMinutes >= value.minMinutes
  ) {
    out.maxMinutes = value.maxMinutes;
  }
  return out;
}

export function sanitizeGroupTimes(value: unknown): GroupTimes {
  if (!isRecord(value)) return {};
  const out: GroupTimes = {};
  const active = sanitizeTimeSpan(value.active);
  const inactive = sanitizeTimeSpan(value.inactive);
  const rest = sanitizeTimeSpan(value.rest);
  if (active) out.active = active;
  if (inactive) out.inactive = inactive;
  if (rest) out.rest = rest;
  if (typeof value.manual === 'boolean') out.manual = value.manual;
  if (isRecord(value.manualFields)) {
    const mf: NonNullable<GroupTimes['manualFields']> = {};
    if (typeof value.manualFields.active === 'boolean') mf.active = value.manualFields.active;
    if (typeof value.manualFields.inactive === 'boolean') mf.inactive = value.manualFields.inactive;
    if (typeof value.manualFields.rest === 'boolean') mf.rest = value.manualFields.rest;
    if (Object.keys(mf).length > 0) out.manualFields = mf;
  }
  return out;
}

export function sanitizeMakeAhead(value: unknown): MakeAheadSpec | undefined {
  if (!isRecord(value)) return undefined;
  const out: MakeAheadSpec = {};
  if (
    typeof value.daysAhead === 'number' &&
    Number.isFinite(value.daysAhead) &&
    value.daysAhead >= 0
  ) {
    out.daysAhead = value.daysAhead;
  }
  if (typeof value.note === 'string' && value.note.trim().length > 0) {
    out.note = value.note;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeYield(value: unknown): YieldSpec | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.min !== 'number' ||
    !Number.isFinite(value.min) ||
    value.min <= 0
  ) {
    return undefined;
  }
  const unit =
    typeof value.unit === 'string' && value.unit.trim().length > 0
      ? value.unit.trim()
      : 'servings';
  const out: YieldSpec = { min: value.min, unit };
  if (
    typeof value.max === 'number' &&
    Number.isFinite(value.max) &&
    value.max > value.min
  ) {
    out.max = value.max;
  }
  return out;
}

export function sanitizeDifficulty(value: unknown): Difficulty {
  if (value === 'easy' || value === 'medium' || value === 'hard') {
    return value;
  }
  return 'medium';
}
