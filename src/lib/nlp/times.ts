/**
 * Deterministic procedure duration extractor classifying active, inactive, and rest times.
 */
import type { GroupTimes, RecipeGroup, TimeSpan } from '$lib/types';

const EXPLICIT_RE =
  /\b(active|inactive|rest(?:ing)?)\s*:\s*(\d+(?:\.\d+)?(?:\s*(?:–|—|-|to)\s*\d+(?:\.\d+)?)?\s*(?:hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)(?:\s+\d+\s*(?:minutes?|mins?|min|m))?)/gi;

const DURATION_RE =
  /\b(?:(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|hr)\s*(?:and\s+)?(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|min)|(\d+(?:\.\d+)?|[½¼¾⅓⅔]|\d+\s*[½¼¾⅓⅔])(?:\s*(?:–|—|-|\bto\b)\s*(\d+(?:\.\d+)?|[½¼¾⅓⅔]|\d+\s*[½¼¾⅓⅔]))?\s*(hours?|hrs?|hr|minutes?|mins?|min|seconds?|secs?|sec))\b/gi;

const SUBWINDOW_PREFIX_RE =
  /\b(?:final|last|remaining|first|next|another\s+final)\s+(?:about\s+)?$/i;

const REST_CUES = /\b(rest|resting|cool|cooling|let\s+sit|let\s+stand|stand\s+for|stand\s+before|set\s+aside\s+to\s+cool)\b/i;
const INACTIVE_CUES =
  /\b(bake|baking|simmer|simmering|boil|boiling|roast|roasting|braise|braising|steam|steaming|chill|chilling|freeze|freezing|refrigerate|marinate|marinating|proof|proofing|rise|rising|steep|steeping|slow\s+cook|poach|poaching|broil|broiling|overnight)\b/i;
const ACTIVE_CUES =
  /\b(saut[eé]|saut[eé]ing|stir|stirring|whisk|whisking|swirl|swirling|chop|chopping|mince|mincing|beat|beating|fold|folding|toss|tossing|knead|kneading|mix|mixing|sear|searing|brown|browning|cook\s+until\s+fragrant|fry|frying|caramelize|reduce|massage|scrub)\b/i;

const FRAC_MAP: Record<string, number> = {
  '½': 0.5,
  '¼': 0.25,
  '¾': 0.75,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
};

function parseNum(token: string): number {
  const s = token.trim();
  if (s in FRAC_MAP) return FRAC_MAP[s];
  const mixed = s.match(/^(\d+)\s*([½¼¾⅓⅔])$/);
  if (mixed) return Number(mixed[1]) + FRAC_MAP[mixed[2]];
  return Number.parseFloat(s);
}

function toMinutes(value: number, unit: string): number {
  const u = unit.toLowerCase();
  if (u.startsWith('h')) return Math.round(value * 60);
  if (u.startsWith('s')) return Math.max(0.25, Math.round((value / 60) * 4) / 4);
  return value;
}

function parseSingleSpanText(text: string): TimeSpan | undefined {
  DURATION_RE.lastIndex = 0;
  const m = DURATION_RE.exec(text);
  if (!m) return undefined;
  if (m[1] && m[2]) {
    const mins = Number(m[1]) * 60 + Number(m[2]);
    return { minMinutes: mins };
  }
  const unit = m[5] ?? 'min';
  const min = toMinutes(parseNum(m[3]), unit);
  const max = m[4] ? toMinutes(parseNum(m[4]), unit) : undefined;
  if (!Number.isFinite(min) || min <= 0) return undefined;
  return max !== undefined && max > min
    ? { minMinutes: min, maxMinutes: max }
    : { minMinutes: min };
}

export function addTimeSpans(
  a?: TimeSpan,
  b?: TimeSpan,
): TimeSpan | undefined {
  if (!a) return b ? { ...b } : undefined;
  if (!b) return { ...a };
  const minMinutes = a.minMinutes + b.minMinutes;
  const maxA = a.maxMinutes ?? a.minMinutes;
  const maxB = b.maxMinutes ?? b.minMinutes;
  const maxMinutes = maxA + maxB;
  return maxMinutes > minMinutes
    ? { minMinutes, maxMinutes }
    : { minMinutes };
}

function classifyClause(context: string): 'active' | 'inactive' | 'rest' {
  if (REST_CUES.test(context)) return 'rest';
  if (INACTIVE_CUES.test(context)) return 'inactive';
  if (ACTIVE_CUES.test(context)) return 'active';
  return 'active';
}

/**
 * Parse active, inactive, and rest times from procedure prose (honoring explicit inline tags first).
 */
export function parseProcedureTimes(procedure: string): GroupTimes {
  if (!procedure.trim()) return {};

  const explicit: GroupTimes = {};
  let hasExplicit = false;

  EXPLICIT_RE.lastIndex = 0;
  for (const match of procedure.matchAll(EXPLICIT_RE)) {
    const kind = match[1].toLowerCase().startsWith('rest')
      ? 'rest'
      : (match[1].toLowerCase() as 'active' | 'inactive');
    const span = parseSingleSpanText(match[2]);
    if (span) {
      explicit[kind] = addTimeSpans(explicit[kind], span);
      hasExplicit = true;
    }
  }
  if (hasExplicit) return explicit;

  const result: GroupTimes = {};
  const clauses = procedure.split(/(?<=[.!?;\n])\s+|,\s+(?=(?:then|and\s+then|let\s+|remove|cool|rest|bake|simmer|boil|roast|saut[eé]|stir|whisk)\b)/i);

  for (const clause of clauses) {
    DURATION_RE.lastIndex = 0;
    for (const match of clause.matchAll(DURATION_RE)) {
      const idx = match.index ?? 0;
      const before = clause.slice(Math.max(0, idx - 32), idx);
      if (SUBWINDOW_PREFIX_RE.test(before)) continue;

      let span: TimeSpan | undefined;
      if (match[1] && match[2]) {
        span = { minMinutes: Number(match[1]) * 60 + Number(match[2]) };
      } else {
        const unit = match[5] ?? 'min';
        const min = toMinutes(parseNum(match[3]), unit);
        const max = match[4] ? toMinutes(parseNum(match[4]), unit) : undefined;
        if (Number.isFinite(min) && min > 0) {
          span = max !== undefined && max > min
            ? { minMinutes: min, maxMinutes: max }
            : { minMinutes: min };
        }
      }
      if (!span) continue;

      const preceding = clause.slice(Math.max(0, idx - 80), idx);
      const bucket = classifyClause(preceding.trim() ? preceding : clause);
      result[bucket] = addTimeSpans(result[bucket], span);
    }
  }

  return result;
}

export function sumRecipeTimes(groups: RecipeGroup[]): {
  active?: TimeSpan;
  inactive?: TimeSpan;
  rest?: TimeSpan;
} {
  let active: TimeSpan | undefined;
  let inactive: TimeSpan | undefined;
  let rest: TimeSpan | undefined;

  for (const g of groups) {
    active = addTimeSpans(active, g.times.active);
    inactive = addTimeSpans(inactive, g.times.inactive);
    rest = addTimeSpans(rest, g.times.rest);
  }

  return {
    ...(active ? { active } : {}),
    ...(inactive ? { inactive } : {}),
    ...(rest ? { rest } : {}),
  };
}

function formatSingleMinutes(mins: number): string {
  if (mins < 1) {
    return `${Math.round(mins * 60)} sec`;
  }
  const rounded = Math.round(mins);
  if (rounded < 60) return `${rounded} min`;
  const hrs = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

export function formatTimeSpan(span?: TimeSpan): string {
  if (!span) return '';
  if (span.maxMinutes !== undefined && span.maxMinutes > span.minMinutes) {
    return `${formatSingleMinutes(span.minMinutes)}–${formatSingleMinutes(span.maxMinutes)}`;
  }
  return formatSingleMinutes(span.minMinutes);
}

/**
 * Format a TimeSpan for an editable manual time input (minutes, supporting ranges like "50–60").
 */
export function formatTimeSpanInput(span?: TimeSpan): string {
  if (!span) return '';
  const min = Math.round(span.minMinutes * 100) / 100;
  if (span.maxMinutes !== undefined && span.maxMinutes > span.minMinutes) {
    const max = Math.round(span.maxMinutes * 100) / 100;
    return `${min}–${max}`;
  }
  return String(min);
}

/**
 * Parse a manual time input such as "15", "20-25", "50–60 min", or "1-1.5 hr".
 * Bare numbers default to minutes.
 */
export function parseTimeSpanInput(raw: string): TimeSpan | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const withUnit = parseSingleSpanText(trimmed);
  if (withUnit) return withUnit;

  const bareRange = trimmed.match(
    /^(\d+(?:\.\d+)?)\s*(?:–|—|-|\bto\b)\s*(\d+(?:\.\d+)?)$/i,
  );
  if (bareRange) {
    const min = Number(bareRange[1]);
    const max = Number(bareRange[2]);
    if (Number.isFinite(min) && min > 0) {
      return Number.isFinite(max) && max > min
        ? { minMinutes: min, maxMinutes: max }
        : { minMinutes: min };
    }
  }

  const bareSingle = trimmed.match(/^(\d+(?:\.\d+)?)$/);
  if (bareSingle) {
    const min = Number(bareSingle[1]);
    if (Number.isFinite(min) && min > 0) return { minMinutes: min };
  }

  return undefined;
}

/**
 * Split a step's procedure prose into checkable non-empty lines, stripping leading bullets.
 */
export function splitProcedureLines(procedure: string): string[] {
  return procedure
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-*•]\s+/, ''))
    .filter(Boolean);
}
