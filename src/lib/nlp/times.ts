/**
 * Deterministic procedure duration & range parser (seconds, minutes, hours, days)
 * classifying active, inactive, and rest times across prose and manual inputs.
 */
import type { GroupTimes, RecipeGroup, TimeSpan } from '$lib/types';

const EXPLICIT_RE =
  /\b(active|inactive|rest(?:ing)?)\s*:\s*([^|\n;]+)/gi;

const NUM = '(?:\\d+\\s*[½¼¾⅓⅔]|\\d+(?:\\.\\d+)?|[½¼¾⅓⅔])';
const PROSE_UNIT =
  '(?:days?|hours?|hrs?|hr|minutes?|mins?|min|seconds?|secs?|sec)';
const MANUAL_UNIT =
  '(?:days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)';

function buildTokenRegex(unitPattern: string): RegExp {
  return new RegExp(
    `\\b(?:` +
      `(\\d+(?:\\.\\d+)?)\\s*(?:days?${unitPattern === MANUAL_UNIT ? '|d' : ''})\\s*(?:and\\s+)?(\\d+(?:\\.\\d+)?)\\s*(?:hours?|hrs?|hr${unitPattern === MANUAL_UNIT ? '|h' : ''})` +
      `|(\\d+(?:\\.\\d+)?)\\s*(?:hours?|hrs?|hr${unitPattern === MANUAL_UNIT ? '|h' : ''})\\s*(?:and\\s+)?(\\d+(?:\\.\\d+)?)\\s*(?:minutes?|mins?|min${unitPattern === MANUAL_UNIT ? '|m' : ''})` +
      `|(${NUM})(?:\\s*(?:–|—|-|\\bto\\b|\\bor\\b)\\s*(${NUM}))?\\s*(${unitPattern})` +
      `)\\b`,
    'gi',
  );
}

const PROSE_TOKEN_RE = buildTokenRegex(PROSE_UNIT);
const MANUAL_TOKEN_RE = buildTokenRegex(MANUAL_UNIT);

const RANGE_GAP_RE =
  /^\s*(?:–|—|-|\bto\b|\bor\b|(?:,?\s*\band\s+|,\s*|\s+)(?:up\s+to|at\s+most)|(?:up\s+to|at\s+most))\s*$/i;
const BETWEEN_GAP_RE = /^\s*\band\b\s*$/i;
const BETWEEN_PREFIX_RE = /\bbetween\s+(?:about\s+)?$/i;

const SUBWINDOW_PREFIX_RE =
  /\b(?:final|last|remaining|first|next|another\s+final)\s+(?:about\s+)?$/i;

const STORAGE_OR_AHEAD_CLAUSE_RE =
  /\b(?:leftovers?|(?:will\s+)?keeps?\s+(?:covered\s+)?(?:in|at|for)|stores?\s+(?:covered\s+)?(?:in|at|for)|can\s+be\s+(?:made|prepared|stored|kept|refrigerated|frozen)|may\s+be\s+(?:made|prepared|stored|kept|refrigerated|frozen)|days?\s+(?:ahead|in\s+advance))\b/i;

const REST_CUES =
  /\b(rest|resting|cool|cooling|let\s+sit|let\s+stand|stand\s+for|stand\s+before|set\s+aside\s+to\s+cool)\b/i;
const INACTIVE_CUES =
  /\b(bake|baking|simmer|simmering|boil|boiling|roast|roasting|braise|braising|steam|steaming|chill|chilling|freeze|freezing|refrigerat\w*|fridge|marinat\w*|proof\w*|cold-proof\w*|rise|rising|steep\w*|slow\s+cook|poach\w*|broil\w*|brin\w*|dry-brin\w*|cur(?:e|ing)|ferment\w*|soak\w*|rehydrat\w*|hydrat\w*|thaw\w*|defrost\w*|overnight)\b/i;
const ACTIVE_CUES =
  /\b(saut[eé]\w*|stir\w*|whisk\w*|swirl\w*|chop\w*|minc\w*|beat\w*|fold\w*|toss\w*|knead\w*|mix\w*|sear\w*|brown\w*|cook\s+until\s+fragrant|fry\w*|carameliz\w*|reduc\w*|massag\w*|scrub\w*)\b/i;

const FRAC_MAP: Record<string, number> = {
  '½': 0.5,
  '¼': 0.25,
  '¾': 0.75,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
};

interface MatchedSpan {
  start: number;
  end: number;
  span: TimeSpan;
}

function parseNum(token: string): number {
  const s = token.trim();
  if (s in FRAC_MAP) return FRAC_MAP[s];
  const mixed = s.match(/^(\d+)\s*([½¼¾⅓⅔])$/);
  if (mixed) return Number(mixed[1]) + FRAC_MAP[mixed[2]];
  return Number.parseFloat(s);
}

function toMinutes(value: number, unit: string): number {
  const u = unit.toLowerCase();
  if (u.startsWith('d')) return Math.round(value * 1440);
  if (u.startsWith('h')) return Math.round(value * 60);
  if (u.startsWith('s')) return Math.max(0.25, Math.round((value / 60) * 4) / 4);
  return value;
}

function extractSpans(text: string, allowShortUnits: boolean): MatchedSpan[] {
  const re = allowShortUnits ? MANUAL_TOKEN_RE : PROSE_TOKEN_RE;
  re.lastIndex = 0;

  const raw: MatchedSpan[] = [];
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const before = text.slice(Math.max(0, start - 32), start);
    if (SUBWINDOW_PREFIX_RE.test(before)) continue;

    let span: TimeSpan | undefined;
    if (m[1] && m[2]) {
      span = { minMinutes: Math.round(Number(m[1]) * 1440 + Number(m[2]) * 60) };
    } else if (m[3] && m[4]) {
      span = { minMinutes: Math.round(Number(m[3]) * 60 + Number(m[4])) };
    } else if (m[5] && m[7]) {
      const min = toMinutes(parseNum(m[5]), m[7]);
      const max = m[6] ? toMinutes(parseNum(m[6]), m[7]) : undefined;
      if (Number.isFinite(min) && min > 0) {
        span =
          max !== undefined && max > min
            ? { minMinutes: min, maxMinutes: max }
            : { minMinutes: min };
      }
    }
    if (span) raw.push({ start, end, span });
  }

  // Merge consecutive atomic durations connected by cross-unit range connectors
  // (e.g. "24 hours and up to 4 days", "30 minutes to 1 hour", "between 45 min and 1 hr 30 min")
  const merged: MatchedSpan[] = [];
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i];
    const next = raw[i + 1];
    if (next && cur.span.maxMinutes === undefined && next.span.maxMinutes === undefined) {
      const gap = text.slice(cur.end, next.start);
      const beforeCur = text.slice(Math.max(0, cur.start - 24), cur.start);
      const isRangeConnector =
        RANGE_GAP_RE.test(gap) ||
        (BETWEEN_GAP_RE.test(gap) && BETWEEN_PREFIX_RE.test(beforeCur));

      if (isRangeConnector && next.span.minMinutes > cur.span.minMinutes) {
        merged.push({
          start: cur.start,
          end: next.end,
          span: {
            minMinutes: cur.span.minMinutes,
            maxMinutes: next.span.minMinutes,
          },
        });
        i += 1;
        continue;
      }
    }
    merged.push(cur);
  }

  return merged;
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
  return maxMinutes > minMinutes ? { minMinutes, maxMinutes } : { minMinutes };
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
    const span = parseTimeSpanInput(match[2]);
    if (span) {
      explicit[kind] = addTimeSpans(explicit[kind], span);
      hasExplicit = true;
    }
  }
  if (hasExplicit) return explicit;

  const result: GroupTimes = {};
  const clauses = procedure.split(
    /(?<=[.!?;\n])\s+|(?:,\s+|\s+and\s+)(?=(?:then|and\s+then|let\s+|remove|cool|rest|bake|simmer|boil|roast|saut[eé]|stir|whisk|refrigerat|chill|marinat)\b)/i,
  );

  for (const clause of clauses) {
    if (STORAGE_OR_AHEAD_CLAUSE_RE.test(clause)) continue;
    for (const item of extractSpans(clause, false)) {
      const preceding = clause.slice(Math.max(0, item.start - 96), item.start);
      const bucket = classifyClause(preceding.trim() ? preceding : clause);
      result[bucket] = addTimeSpans(result[bucket], item.span);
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
  if (rounded >= 1440) {
    let days = Math.floor(rounded / 1440);
    let remHrs = Math.round((rounded % 1440) / 60);
    if (remHrs >= 24) {
      days += 1;
      remHrs = 0;
    }
    const dayLabel = days === 1 ? '1 day' : `${days} days`;
    return remHrs === 0 ? dayLabel : `${dayLabel} ${remHrs} hr`;
  }
  if (rounded < 60) return `${rounded} min`;
  const hrs = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

export function formatTimeSpan(span?: TimeSpan): string {
  if (!span) return '';
  const minLabel = formatSingleMinutes(span.minMinutes);
  if (span.maxMinutes !== undefined && span.maxMinutes > span.minMinutes) {
    const maxLabel = formatSingleMinutes(span.maxMinutes);
    if (maxLabel !== minLabel) {
      return `${minLabel}–${maxLabel}`;
    }
  }
  return minLabel;
}

/**
 * Format a TimeSpan for an editable manual time input.
 * Uses compact bare minutes under 2 hours and readable units (hr / days) for longer spans.
 */
export function formatTimeSpanInput(span?: TimeSpan): string {
  if (!span) return '';
  const maxRef = span.maxMinutes ?? span.minMinutes;
  if (maxRef >= 120) {
    return formatTimeSpan(span);
  }
  const min = Math.round(span.minMinutes * 100) / 100;
  if (span.maxMinutes !== undefined && span.maxMinutes > span.minMinutes) {
    const max = Math.round(span.maxMinutes * 100) / 100;
    if (max > min) {
      return `${min}–${max}`;
    }
  }
  return String(min);
}

/**
 * Parse a manual time input such as "15", "20-25", "50–60 min", "1-1.5 hr",
 * "24h–4d", or "at least 24 hours and up to 4 days". Bare numbers default to minutes.
 */
export function parseTimeSpanInput(raw: string): TimeSpan | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const matched = extractSpans(trimmed, true);
  if (matched.length > 0) {
    return matched[0].span;
  }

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
 * Merge newly parsed procedure times into existing GroupTimes without overwriting
 * individual fields the user has manually edited.
 */
export function mergeParsedTimes(
  current: GroupTimes,
  procedure: string,
): GroupTimes {
  const parsed = parseProcedureTimes(procedure);
  const manualFields = current.manualFields ?? {};
  const legacyAllManual = Boolean(current.manual && !current.manualFields);
  const next: GroupTimes = {};

  for (const kind of ['active', 'inactive', 'rest'] as const) {
    const locked = legacyAllManual || Boolean(manualFields[kind]);
    const val = locked ? current[kind] : parsed[kind];
    if (val) next[kind] = val;
  }

  if (legacyAllManual) {
    next.manual = true;
  } else if (Object.values(manualFields).some(Boolean)) {
    next.manualFields = { ...manualFields };
  }

  return next;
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
