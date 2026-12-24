/**
 * Deterministic step duration resolution, inactive-phase classification,
 * flexible rest modeling, mandatory overnight detection, and untimed prep estimation.
 */
import { mergeParsedTimes, splitProcedureLines } from '$lib/nlp';
import type { RecipeGroup, TimeSpan } from '$lib/types';
import type { InactiveKind } from './types';

export interface ResolvedDurations {
  activeMinutes: number;
  inactiveMinutes: number;
  restMinutes: number;
  restMinMinutes: number;
  restMaxMinutes: number;
  inactiveKind: InactiveKind;
  activeSpan?: TimeSpan;
  inactiveSpan?: TimeSpan;
  restSpan?: TimeSpan;
  waitMaxMinutes: number;
  estimated: boolean;
  implicitOvernight: boolean;
}

const LONG_WAIT_MIN = 720;
const RANGE_PERCENTILE = 0.8;

const PREP_ING_RE =
  /\b(chop\w*|dic\w*|minc\w*|slic\w*|julienn\w*|grat\w*|shred\w*|peel\w*|zest\w*|crush\w*|trim\w*|core\w*|seed\w*|halv\w*|quarter\w*|cube\w*|finely|coarsely|thinly|julienne)\b/i;

const OPTIONAL_OVERNIGHT_RE =
  /\b(?:can|may|could)\s+be\s+(?:made|prepared|done|assembled|baked|cooked|chilled)\s+(?:up\s+to\s+\d+\s+days?\s+ahead|(?:the\s+)?night\s+before|ahead|overnight)\b|\b(?:make|made|prepare|prepared)\s+(?:the\s+)?night\s+before\b/i;

const MANDATORY_OVERNIGHT_RE = /\b(?:overnight|next\s+(?:day|morning))\b/i;
const NIGHT_BEFORE_RE = /\bthe\s+night\s+before\b/i;

const WAIT_VERB_RE =
  /\b(chill\w*|refrigerat\w*|fridge|brin\w*|dry[\s-]brin\w*|marinat\w*|soak\w*|proof\w*|cold[\s-]proof\w*|rise|rising|rest\w*|thaw\w*|defrost\w*|steep\w*|ferment\w*|cur(?:e|ing)|freeze|freezing|sit|stand)\b/i;

const CHILL_INACTIVE_RE =
  /\b(refrigerat\w*|fridge|chill\w*|freeze|freezing|cold[\s-]proof\w*|brin\w*|dry[\s-]brin\w*|marinat\w*|cur(?:e|ing))\b/i;
const OVEN_INACTIVE_RE =
  /\b(bake|baking|roast|roasting|broil|broiling|oven|convection)\b/i;
const STOVETOP_INACTIVE_RE =
  /\b(simmer\w*|boil\w*|poach\w*|steam\w*|slow[\s-]cook\w*|pressure[\s-]cook\w*|brais\w*)\b/i;
const COUNTER_INACTIVE_RE =
  /\b(proof\w*|rise|rising|steep\w*|soak\w*|room\s+temperature|temper\w*|thaw\w*|defrost\w*|ferment\w*)\b/i;

/**
 * Pick a percentile (default p80) of a TimeSpan range.
 */
export function pickRangeMinutes(
  span?: TimeSpan,
  percentile = RANGE_PERCENTILE,
): number {
  if (!span) return 0;
  const min = Math.max(0, span.minMinutes);
  const max = Math.max(min, span.maxMinutes ?? min);
  return Math.round(min + (max - min) * percentile);
}

export function classifyInactiveKind(
  procedure: string,
  inactiveMinutes: number,
  hasOvenTemp: boolean,
): InactiveKind {
  if (inactiveMinutes >= LONG_WAIT_MIN && CHILL_INACTIVE_RE.test(procedure)) {
    return 'chill';
  }
  if (hasOvenTemp || OVEN_INACTIVE_RE.test(procedure)) return 'oven';
  if (STOVETOP_INACTIVE_RE.test(procedure)) return 'stovetop';
  if (CHILL_INACTIVE_RE.test(procedure)) return 'chill';
  if (COUNTER_INACTIVE_RE.test(procedure)) return 'counter';
  return 'other';
}

function detectImplicitOvernight(procedure: string, existingWaitMax: number): boolean {
  if (existingWaitMax >= 360) return false;
  if (!procedure.trim()) return false;
  const cleaned = procedure.replace(OPTIONAL_OVERNIGHT_RE, ' ');
  if (MANDATORY_OVERNIGHT_RE.test(cleaned)) {
    return true;
  }
  if (NIGHT_BEFORE_RE.test(cleaned) && WAIT_VERB_RE.test(cleaned)) {
    return true;
  }
  return false;
}

function estimateUntimedActiveMinutes(group: RecipeGroup, scale: number): number {
  const lines = splitProcedureLines(group.procedure);
  if (group.ingredients.length === 0 && lines.length === 0) return 0;

  let prepCount = 0;
  let simpleCount = 0;
  for (const ing of group.ingredients) {
    const text = `${ing.prep ?? ''} ${ing.raw}`;
    if (PREP_ING_RE.test(text)) prepCount += 1;
    else simpleCount += 1;
  }

  const lineBonus = Math.max(0, lines.length - 1) * 1.5;
  let raw = 2 + prepCount * 2 + simpleCount * 0.5 + lineBonus;
  if (scale >= 2) {
    raw *= Math.min(1.5, 1 + (scale - 1) * 0.2);
  }
  const rounded = Math.round(raw / 5) * 5;
  return Math.min(25, Math.max(5, rounded));
}

export function resolveStepDurations(
  group: RecipeGroup,
  scale: number,
  hasOvenTemp = false,
): ResolvedDurations {
  const hasAnyTimes = Boolean(
    group.times.active || group.times.inactive || group.times.rest,
  );
  const effectiveTimes =
    group.procedure.trim() && !group.times.manual
      ? (() => {
          const merged = mergeParsedTimes(group.times, group.procedure);
          return merged.active || merged.inactive || merged.rest || !hasAnyTimes
            ? merged
            : group.times;
        })()
      : group.times;

  let activeSpan = effectiveTimes.active;
  let inactiveSpan = effectiveTimes.inactive;
  const restSpan = effectiveTimes.rest;

  const restMinMinutes = restSpan ? Math.max(0, Math.round(restSpan.minMinutes)) : 0;
  const restMaxMinutes = restSpan
    ? Math.max(restMinMinutes, Math.round(restSpan.maxMinutes ?? restSpan.minMinutes))
    : 0;
  const hasFlexibleRest = restMaxMinutes > restMinMinutes;

  let activeMinutes = pickRangeMinutes(activeSpan);
  // When a step has a flexible rest cushion (e.g. 30–75 min rest after a 3–4 hr roast),
  // rest absorbs cooking variance: schedule cook at p50 + restMin instead of double-buffering p80 + p80.
  let inactiveMinutes =
    hasFlexibleRest && inactiveSpan && (inactiveSpan.maxMinutes ?? 0) < LONG_WAIT_MIN
      ? pickRangeMinutes(inactiveSpan, 0.5)
      : pickRangeMinutes(inactiveSpan);
  const restMinutes = restMinMinutes;

  const inactiveMax = Math.round(
    inactiveSpan?.maxMinutes ?? inactiveSpan?.minMinutes ?? 0,
  );
  let waitMaxMinutes = Math.max(inactiveMax, restMaxMinutes);

  const implicitOvernight = detectImplicitOvernight(
    group.procedure,
    waitMaxMinutes,
  );
  if (implicitOvernight) {
    inactiveMinutes = Math.max(inactiveMinutes, LONG_WAIT_MIN);
    waitMaxMinutes = Math.max(waitMaxMinutes, LONG_WAIT_MIN);
    inactiveSpan ??= { minMinutes: LONG_WAIT_MIN };
  }

  let estimated = false;
  if (activeMinutes === 0 && inactiveMinutes === 0 && restMinutes === 0) {
    const est = estimateUntimedActiveMinutes(group, scale);
    if (est > 0) {
      activeMinutes = est;
      activeSpan = { minMinutes: est };
      estimated = true;
    }
  }

  const inactiveKind = classifyInactiveKind(
    group.procedure,
    inactiveMinutes,
    hasOvenTemp,
  );

  return {
    activeMinutes,
    inactiveMinutes,
    restMinutes,
    restMinMinutes,
    restMaxMinutes,
    inactiveKind,
    activeSpan,
    inactiveSpan,
    restSpan,
    waitMaxMinutes,
    estimated,
    implicitOvernight,
  };
}
