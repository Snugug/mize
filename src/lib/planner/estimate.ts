/**
 * Deterministic step duration resolution, mandatory overnight detection,
 * and untimed prep estimation for the meal prep planner.
 */
import { mergeParsedTimes, splitProcedureLines } from '$lib/nlp';
import type { PrepStrategy, RecipeGroup, TimeSpan } from '$lib/types';

export interface ResolvedDurations {
  activeMinutes: number;
  inactiveMinutes: number;
  restMinutes: number;
  waitMaxMinutes: number;
  estimated: boolean;
  implicitOvernight: boolean;
}

const LONG_WAIT_MIN = 720;

const PREP_ING_RE =
  /\b(chop\w*|dic\w*|minc\w*|slic\w*|julienn\w*|grat\w*|shred\w*|peel\w*|zest\w*|crush\w*|trim\w*|core\w*|seed\w*|halv\w*|quarter\w*|cube\w*|finely|coarsely|thinly|julienne)\b/i;

const OPTIONAL_OVERNIGHT_RE =
  /\b(?:can|may|could)\s+be\s+(?:made|prepared|done|assembled|baked|cooked|chilled)\s+(?:up\s+to\s+\d+\s+days?\s+ahead|(?:the\s+)?night\s+before|ahead|overnight)\b|\b(?:make|made|prepare|prepared)\s+(?:the\s+)?night\s+before\b/i;

const MANDATORY_OVERNIGHT_RE =
  /\b(?:overnight|next\s+(?:day|morning))\b/i;

const NIGHT_BEFORE_RE = /\bthe\s+night\s+before\b/i;

const WAIT_VERB_RE =
  /\b(chill\w*|refrigerat\w*|fridge|brin\w*|dry[\s-]brin\w*|marinat\w*|soak\w*|proof\w*|cold[\s-]proof\w*|rise|rising|rest\w*|thaw\w*|defrost\w*|steep\w*|ferment\w*|cur(?:e|ing)|freeze|freezing|sit|stand)\b/i;

function pickSameDayMinutes(span?: TimeSpan): number {
  if (!span) return 0;
  return Math.max(0, Math.round(span.maxMinutes ?? span.minMinutes));
}

function pickWaitMinutes(span?: TimeSpan): { schedule: number; max: number } {
  if (!span) return { schedule: 0, max: 0 };
  const min = Math.max(0, Math.round(span.minMinutes));
  const max = Math.max(min, Math.round(span.maxMinutes ?? min));
  if (min >= LONG_WAIT_MIN || max >= LONG_WAIT_MIN) {
    return { schedule: min, max };
  }
  return { schedule: max, max };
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
  strategy: PrepStrategy,
): ResolvedDurations {
  // Re-evaluate non-manual fields from prose when prose has durations so previously saved
  // recipes automatically benefit from parser improvements (e.g. ignoring leftover storage notes).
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

  let activeMinutes = pickSameDayMinutes(effectiveTimes.active);
  const inactivePicked = pickWaitMinutes(effectiveTimes.inactive);
  const restPicked = pickWaitMinutes(effectiveTimes.rest);

  let inactiveMinutes = inactivePicked.schedule;
  const restMinutes = restPicked.schedule;
  let waitMaxMinutes = Math.max(inactivePicked.max, restPicked.max);

  const implicitOvernight = detectImplicitOvernight(
    group.procedure,
    waitMaxMinutes,
  );
  if (implicitOvernight) {
    inactiveMinutes = Math.max(inactiveMinutes, LONG_WAIT_MIN);
    waitMaxMinutes = Math.max(waitMaxMinutes, LONG_WAIT_MIN);
  }

  let estimated = false;
  if (
    strategy === 'auto' &&
    activeMinutes === 0 &&
    inactiveMinutes === 0 &&
    restMinutes === 0
  ) {
    const est = estimateUntimedActiveMinutes(group, scale);
    if (est > 0) {
      activeMinutes = est;
      estimated = true;
    }
  }

  return {
    activeMinutes,
    inactiveMinutes,
    restMinutes,
    waitMaxMinutes,
    estimated,
    implicitOvernight,
  };
}
