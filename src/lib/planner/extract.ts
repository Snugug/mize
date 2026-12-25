/**
 * Per-group culinary NLP signal extraction: make-ahead windows, oven temps,
 * shared equipment resources, and dish holdability cues.
 */
import { splitProcedureLines } from '$lib/nlp';
import type { RecipeGroup, RecipeRecord } from '$lib/types';
import { resolveStepDurations } from './estimate';
import type { AnalyzedStep, MakeAheadSource, ResourceTag } from './types';

const LONG_WAIT_MIN = 720;
const MINUTES_PER_DAY = 1440;

const EXPLICIT_DAYS_AHEAD_RE =
  /(?:up\s+to|for\s+up\s+to)?\s*(\d+)\s*(?:to|–|-)?\s*(\d+)?\s*days?\s*(?:ahead|in\s+advance)\b/i;

const EXPLICIT_STORE_REHEAT_RE =
  /(?:keeps?|stores?|refrigerat\w*|chill\w*|can\s+be\s+(?:stored|kept|refrigerated|chilled))\s+(?:covered\s+)?(?:in\s+the\s+(?:fridge|refrigerator)\s+)?(?:for\s+)?(?:up\s+to\s+)?(\d+)\s*(?:to|–|-)?\s*(\d+)?\s*days?\b/i;

const REHEAT_OR_AHEAD_CONTEXT_RE =
  /\b(make[\s-]ahead|made\s+ahead|in\s+advance|ahead\s+of\s+time|before\s+(?:serving|baking|roasting|cooking)|reheat\w*|warm\w*\s+(?:before|prior|when\s+ready)|until\s+ready\s+to)\b/i;

const LEFTOVER_CLAUSE_RE = /\bleftovers?\b/i;

const EXPLICIT_GENERIC_AHEAD_RE =
  /\b(make[\s-]ahead|made\s+ahead|day\s+ahead|(?:can|may|could)\s+be\s+(?:made|prepared|done|baked|assembled)\s+(?:the\s+)?night\s+before|made\s+the\s+night\s+before|ahead\s+of\s+time)\b/i;

const FREEZE_AHEAD_RE = /\bfreez\w*\s+(?:for\s+)?up\s+to\b/i;

const SERVE_IMMEDIATELY_RE =
  /\b(serve\s+immediately|right\s+away|while\s+hot|just\s+before\s+serving|pan[\s-]fry|deep[\s-]fry|stir[\s-]fry|poach\s+eggs|souffl[eé]|toss\s+(?:the\s+)?(?:salad|greens)|drizzle\s+just\s+before|whip\s+cream\s+just\s+before)\b/i;

const COLD_COMPONENT_TIER2_RE =
  /\b(dough|pastry|pie\s+crust|crust|tart\s+shell|brine|marinade|dry[\s-]rub|spice\s+rub|pickl\w*)\b/i;

const COLD_COMPONENT_TIER1_RE =
  /\b(vinaigrette|dressing|compound\s+butter|herb\s+butter)\b/i;

const HEAT_VERB_RE =
  /\b(reheat|warm|bake|baking|roast|roasting|simmer|simmering|boil|boiling|broil|broiling|sear|searing|saut[eé]\w*|fry|frying|grill|grilling|braise|braising|steam|steaming|poach|poaching|brown|browning|cook|cooking)\b/i;

const ROOM_TEMP_HOLD_RE =
  /\b(cool\s+completely|let\s+cool|chill\s+(?:until\s+set|completely|thoroughly)|room\s+temperature)\b/i;

const ROOM_TEMP_DISH_RE =
  /\b(pie|tart|cake|cookie|brownie|cheesecake|mousse|panna\s+cotta)\b/i;

const OVEN_CLAUSE_RE = /\b(oven|preheat|bake|baking|roast|roasting|convection)\b/i;
const NON_OVEN_TEMP_RE =
  /\b(internal|thermometer|reaches?|oil|deep[\s-]fry|candy|syrup|sugar|water|milk|yeast)\b/i;
const TEMP_RE =
  /(\d{3})\s*°?\s*([FC])\b|\b(\d{3})\s+degrees?\s*(F|C|fahrenheit|celsius)?\b|(\d{3})\s*°(?!\s*[FC]\b)/gi;

const BROILER_RE = /\bbroil(?:er|ing)?\b/i;
const STOVETOP_RE =
  /\b(stovetop|skillet|saucepan|dutch\s+oven|pot|pan|simmer|boil|saut[eé]|sear|whisk\s+over|medium\s+heat|high\s+heat|low\s+heat)\b/i;
const GRILL_RE = /\b(grill|grilling|barbecue|charcoal)\b/i;
const SLOW_COOKER_RE = /\b(slow[\s-]cooker|crock[\s-]?pot)\b/i;
const PRESSURE_COOKER_RE = /\b(pressure[\s-]cooker|instant\s+pot)\b/i;
const STAND_MIXER_RE = /\b(stand\s+mixer|paddle\s+attachment|dough\s+hook)\b/i;

function deriveTitle(group: RecipeGroup, index: number): string {
  const explicit = group.title?.trim();
  if (explicit) return explicit;
  const firstLine = splitProcedureLines(group.procedure)[0];
  if (!firstLine) return `Step ${index + 1}`;
  if (firstLine.length <= 64) return firstLine;
  return `${firstLine.slice(0, 61).trimEnd()}…`;
}

function parseTempF(match: RegExpMatchArray): number | undefined {
  const numStr = match[1] ?? match[3] ?? match[5];
  const unitRaw = (match[2] ?? match[4] ?? 'F').toLowerCase();
  const value = Number(numStr);
  if (!Number.isFinite(value)) return undefined;
  const fahrenheit = unitRaw.startsWith('c')
    ? Math.round((value * 9) / 5 + 32)
    : Math.round(value);
  if (fahrenheit < 175 || fahrenheit > 550) return undefined;
  return fahrenheit;
}

function extractOvenTemp(procedure: string, hasOvenEquip: boolean): number | undefined {
  if (!procedure.trim()) return undefined;
  const clauses = procedure.split(/(?<=[.!?;\n])\s+|,\s*(?=(?:then|until|and\s+then)\b)/i);

  const scanClause = (clause: string): number | undefined => {
    TEMP_RE.lastIndex = 0;
    for (const m of clause.matchAll(TEMP_RE)) {
      const idx = m.index ?? 0;
      const nearby = clause.slice(Math.max(0, idx - 32), Math.min(clause.length, idx + 24));
      if (NON_OVEN_TEMP_RE.test(nearby)) continue;
      const f = parseTempF(m);
      if (f !== undefined) return f;
    }
    return undefined;
  };

  for (const clause of clauses) {
    if (OVEN_CLAUSE_RE.test(clause)) {
      const f = scanClause(clause);
      if (f !== undefined) return f;
    }
  }

  if (hasOvenEquip) {
    for (const clause of clauses) {
      if (NON_OVEN_TEMP_RE.test(clause)) continue;
      const f = scanClause(clause);
      if (f !== undefined) return f;
    }
  }

  return undefined;
}

function extractResources(
  procedure: string,
  ovenTempF?: number,
): ResourceTag[] {
  const set = new Set<ResourceTag>();

  if (BROILER_RE.test(procedure)) set.add('broiler');
  if (ovenTempF !== undefined || OVEN_CLAUSE_RE.test(procedure)) set.add('oven');
  if (STOVETOP_RE.test(procedure)) set.add('stovetop');
  if (GRILL_RE.test(procedure)) set.add('grill');
  if (SLOW_COOKER_RE.test(procedure)) set.add('slow-cooker');
  if (PRESSURE_COOKER_RE.test(procedure)) set.add('pressure-cooker');
  if (STAND_MIXER_RE.test(procedure)) set.add('stand-mixer');

  return [...set];
}

function extractExplicitMakeAhead(group: RecipeGroup): number {
  let days = 0;
  if (group.makeAhead?.daysAhead && group.makeAhead.daysAhead > 0) {
    days = Math.max(days, Math.round(group.makeAhead.daysAhead));
  }
  const text = `${group.title ?? ''} ${group.procedure}`;
  const clauses = text.split(/(?<=[.!?;\n])\s+/);

  for (const clause of clauses) {
    if (LEFTOVER_CLAUSE_RE.test(clause)) continue;

    const aheadMatch = clause.match(EXPLICIT_DAYS_AHEAD_RE);
    if (aheadMatch) {
      const val = Number(aheadMatch[2] ?? aheadMatch[1]);
      if (Number.isFinite(val) && val > 0) days = Math.max(days, val);
    }

    const storeMatch = clause.match(EXPLICIT_STORE_REHEAT_RE);
    if (storeMatch && REHEAT_OR_AHEAD_CONTEXT_RE.test(text)) {
      const val = Number(storeMatch[2] ?? storeMatch[1]);
      if (Number.isFinite(val) && val > 0) days = Math.max(days, val);
    }

    if (EXPLICIT_GENERIC_AHEAD_RE.test(clause)) {
      days = Math.max(days, 1);
    }

    if (FREEZE_AHEAD_RE.test(clause) && REHEAT_OR_AHEAD_CONTEXT_RE.test(text)) {
      days = Math.max(days, 3);
    }
  }
  return Math.min(5, days);
}

/**
 * Only infer make-ahead for non-final, zero-heat cold-storable component steps
 * (e.g. pie dough, brine, marinade, rub, vinaigrette, compound butter).
 * Never assume a final step or any cooked/heated dish can be made ahead and reheated.
 */
function inferMakeAheadDays(
  group: RecipeGroup,
  groupIndex: number,
  groupCount: number,
  serveImmediately: boolean,
  hasHeatVerb: boolean,
): number {
  if (serveImmediately || hasHeatVerb) return 0;
  if (groupIndex >= groupCount - 1) return 0;

  const stepText = `${group.title ?? ''} ${group.procedure}`;
  if (COLD_COMPONENT_TIER2_RE.test(stepText)) return 2;
  if (COLD_COMPONENT_TIER1_RE.test(stepText)) return 1;
  return 0;
}

function computeHoldMinutes(
  stepText: string,
  fullText: string,
  restMinutes: number,
  serveImmediately: boolean,
): { holdMinutes: number; isRoomTempOrCold: boolean } {
  if (serveImmediately) {
    return { holdMinutes: 0, isRoomTempOrCold: false };
  }
  if (ROOM_TEMP_HOLD_RE.test(stepText) || ROOM_TEMP_DISH_RE.test(fullText)) {
    return { holdMinutes: 240, isRoomTempOrCold: true };
  }
  if (restMinutes > 0) {
    return { holdMinutes: restMinutes, isRoomTempOrCold: false };
  }
  return { holdMinutes: 0, isRoomTempOrCold: false };
}

export function analyzeRecipeSteps(
  recipe: RecipeRecord,
  scale: number,
  entryKey = recipe.id,
  displayName = recipe.name,
): AnalyzedStep[] {
  const hasOvenEquip = recipe.equipment.some((e) => /\boven\b/i.test(e));
  const count = recipe.groups.length;

  return recipe.groups.map((group, groupIndex) => {
    const stepText = `${group.title ?? ''} ${group.procedure}`;
    const fullText = `${displayName} ${stepText}`;
    const serveImmediately = SERVE_IMMEDIATELY_RE.test(stepText);
    const hasHeatVerb = HEAT_VERB_RE.test(stepText);
    const ovenTempF = extractOvenTemp(group.procedure, hasOvenEquip);
    const resources = extractResources(group.procedure, ovenTempF);
    const dur = resolveStepDurations(group, scale, ovenTempF !== undefined);

    const waitSchedule = Math.max(dur.inactiveMinutes, dur.restMinutes);
    const requiredDaysBefore =
      waitSchedule >= LONG_WAIT_MIN
        ? Math.max(1, Math.round(waitSchedule / MINUTES_PER_DAY))
        : 0;
    const rangeMaxDays =
      dur.waitMaxMinutes >= LONG_WAIT_MIN
        ? Math.min(5, Math.max(requiredDaysBefore, Math.ceil(dur.waitMaxMinutes / MINUTES_PER_DAY)))
        : 0;

    const explicitDays = extractExplicitMakeAhead(group);
    const inferredDays = inferMakeAheadDays(
      group,
      groupIndex,
      count,
      serveImmediately,
      hasHeatVerb,
    );

    let makeAheadSource: MakeAheadSource = 'none';
    let maxMakeAheadDays = Math.max(requiredDaysBefore, rangeMaxDays);
    if (requiredDaysBefore > 0) {
      makeAheadSource = 'required';
      maxMakeAheadDays = Math.max(maxMakeAheadDays, explicitDays);
    } else if (explicitDays > 0) {
      makeAheadSource = 'explicit';
      maxMakeAheadDays = explicitDays;
    } else if (inferredDays > 0) {
      makeAheadSource = 'inferred';
      maxMakeAheadDays = inferredDays;
    }

    const { holdMinutes, isRoomTempOrCold } = computeHoldMinutes(
      stepText,
      fullText,
      dur.restMaxMinutes,
      serveImmediately,
    );

    const isHotCookStep =
      hasHeatVerb && !isRoomTempOrCold && !serveImmediately;

    return {
      id: `${entryKey}:${group.id}`,
      entryKey,
      recipeId: recipe.id,
      recipeName: displayName,
      groupId: group.id,
      groupIndex,
      groupCount: count,
      scale,
      title: deriveTitle(group, groupIndex),
      activeMinutes: dur.activeMinutes,
      inactiveMinutes: dur.inactiveMinutes,
      restMinutes: dur.restMinutes,
      restMinMinutes: dur.restMinMinutes,
      restMaxMinutes: dur.restMaxMinutes,
      inactiveKind: dur.inactiveKind,
      activeSpan: dur.activeSpan,
      inactiveSpan: dur.inactiveSpan,
      restSpan: dur.restSpan,
      waitMaxMinutes: dur.waitMaxMinutes,
      estimated: dur.estimated,
      implicitOvernight: dur.implicitOvernight,
      requiredDaysBefore,
      maxMakeAheadDays,
      makeAheadSource,
      ovenTempF,
      resources,
      holdMinutes,
      isHotCookStep,
      hasHeatVerb,
      isRoomTempOrCold,
      serveImmediately,
    };
  });
}
