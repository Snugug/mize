/**
 * Step-level and equipment-list semantic diff helpers for recipe change history.
 */
import { formatTimeSpan } from '$lib/nlp';
import type {
  GroupTimes,
  MakeAheadSpec,
  RecipeGroup,
  RecipeRecord,
  RecipeVariantStepOverride,
  SubRecipeRef,
  TimeSpan,
} from '$lib/types';
import { normalizeProcedureText } from './history-canonical';
import {
  diffIngredientLines,
  diffProcedureLines,
  diffWords,
  type IngredientLineDiff,
  type ProcedureLineDiff,
  type TextDiffSegment,
} from './history-diff-text';

export interface ListDiff {
  added: string[];
  removed: string[];
}

export interface StepSnapshotMeta {
  optional?: boolean;
  times?: string;
  makeAhead?: string;
  subRecipe?: string;
}

export interface StepDiff {
  groupId: string;
  kind: 'added' | 'removed' | 'modified' | 'reordered';
  title: string;
  stepNumberBefore?: number;
  stepNumberAfter?: number;
  titleChange?: { before: string; after: string };
  optionalChange?: { before: boolean; after: boolean };
  makeAheadChange?: { before: string; after: string };
  timesChange?: { before: string; after: string };
  subRecipeChange?: { before: string; after: string };
  ingredientDiffs: IngredientLineDiff[];
  procedureDiff?: TextDiffSegment[];
  procedureLineDiffs?: ProcedureLineDiff[];
  unchangedProcedure?: string;
  addedSnapshot?: RecipeGroup;
  removedSnapshot?: RecipeGroup;
  snapshotMeta?: StepSnapshotMeta;
}

export function diffEquipmentLists(
  prevList?: readonly string[],
  currList?: readonly string[],
): ListDiff | undefined {
  const prevMap = new Map<string, string>();
  const currMap = new Map<string, string>();
  for (const item of prevList ?? []) {
    const trimmed = item.trim();
    if (trimmed) prevMap.set(trimmed.toLowerCase(), trimmed);
  }
  for (const item of currList ?? []) {
    const trimmed = item.trim();
    if (trimmed) currMap.set(trimmed.toLowerCase(), trimmed);
  }
  const added = [...currMap.entries()]
    .filter(([k]) => !prevMap.has(k))
    .map(([, v]) => v);
  const removed = [...prevMap.entries()]
    .filter(([k]) => !currMap.has(k))
    .map(([, v]) => v);
  if (added.length === 0 && removed.length === 0) return undefined;
  return { added, removed };
}

function normalizeSpan(span?: TimeSpan): TimeSpan | undefined {
  if (!span) return undefined;
  const min = Math.round(span.minMinutes);
  const max = span.maxMinutes !== undefined ? Math.round(span.maxMinutes) : undefined;
  return max !== undefined && max > min
    ? { minMinutes: min, maxMinutes: max }
    : { minMinutes: min };
}

export function formatTimesSummary(times?: GroupTimes): string {
  const parts: string[] = [];
  const active = normalizeSpan(times?.active);
  const inactive = normalizeSpan(times?.inactive);
  const rest = normalizeSpan(times?.rest);
  if (active) parts.push(`Active ${formatTimeSpan(active)}`);
  if (inactive) parts.push(`Inactive ${formatTimeSpan(inactive)}`);
  if (rest) parts.push(`Rest ${formatTimeSpan(rest)}`);
  return parts.join(', ');
}

export function formatMakeAheadSummary(spec?: MakeAheadSpec): string {
  if (!spec) return '';
  const days = spec.daysAhead;
  const note = (spec.note ?? '').trim();
  if (days === undefined && !note) return '';
  const parts: string[] = [];
  if (days !== undefined) {
    parts.push(days === 1 ? '1 day ahead' : `${days} days ahead`);
  }
  if (note) parts.push(note);
  return parts.join(' — ');
}

export function formatSubRecipeLabel(
  ref: SubRecipeRef | undefined,
  recipeMap?: ReadonlyMap<string, RecipeRecord>,
): string {
  if (!ref) return '';
  const target = recipeMap?.get(ref.recipeId);
  let label = target ? target.name : 'Deleted sub-recipe';
  if (ref.variantId) {
    const v = target?.variants?.find((item) => item.id === ref.variantId);
    label += ` · ${v ? v.name : 'Deleted variant'}`;
  }
  const scale = ref.scale ?? 1;
  if (scale !== 1) {
    const clean = Number.isInteger(scale)
      ? String(scale)
      : String(Number(scale.toFixed(2)));
    label += ` (${clean}×)`;
  }
  return label;
}

export function buildStepSnapshotMeta(
  group: RecipeVariantStepOverride,
  recipeMap?: ReadonlyMap<string, RecipeRecord>,
): StepSnapshotMeta | undefined {
  const times = formatTimesSummary(group.times);
  const makeAhead = formatMakeAheadSummary(group.makeAhead);
  const subRecipe = formatSubRecipeLabel(group.subRecipe, recipeMap);
  const optional = Boolean(group.optional);
  if (!optional && !times && !makeAhead && !subRecipe) return undefined;
  return {
    ...(optional ? { optional: true } : {}),
    ...(times ? { times } : {}),
    ...(makeAhead ? { makeAhead } : {}),
    ...(subRecipe ? { subRecipe } : {}),
  };
}

export function stepDisplayLabel(
  group: RecipeVariantStepOverride,
  fallbackIdx?: number,
): string {
  const t = group.title?.trim();
  if (t) return t;
  return fallbackIdx !== undefined ? `Step ${fallbackIdx + 1}` : 'Step';
}

export function diffStepBodies(
  groupId: string,
  prev: RecipeVariantStepOverride,
  curr: RecipeVariantStepOverride,
  fallbackIdx: number | undefined,
  recipeMap?: ReadonlyMap<string, RecipeRecord>,
): StepDiff | undefined {
  const prevTitle = (prev.title ?? '').trim();
  const currTitle = (curr.title ?? '').trim();
  const titleChange =
    prevTitle !== currTitle ? { before: prevTitle, after: currTitle } : undefined;

  const prevOpt = Boolean(prev.optional);
  const currOpt = Boolean(curr.optional);
  const optionalChange =
    prevOpt !== currOpt ? { before: prevOpt, after: currOpt } : undefined;

  const prevMake = formatMakeAheadSummary(prev.makeAhead);
  const currMake = formatMakeAheadSummary(curr.makeAhead);
  const makeAheadChange =
    prevMake !== currMake ? { before: prevMake, after: currMake } : undefined;

  const prevTimes = formatTimesSummary(prev.times);
  const currTimes = formatTimesSummary(curr.times);
  const timesChange =
    prevTimes !== currTimes ? { before: prevTimes, after: currTimes } : undefined;

  const prevSubKey = prev.subRecipe
    ? `${prev.subRecipe.recipeId}:${prev.subRecipe.variantId ?? ''}:${prev.subRecipe.scale ?? 1}`
    : '';
  const currSubKey = curr.subRecipe
    ? `${curr.subRecipe.recipeId}:${curr.subRecipe.variantId ?? ''}:${curr.subRecipe.scale ?? 1}`
    : '';
  const subRecipeChange =
    prevSubKey !== currSubKey
      ? {
          before: formatSubRecipeLabel(prev.subRecipe, recipeMap),
          after: formatSubRecipeLabel(curr.subRecipe, recipeMap),
        }
      : undefined;

  const rawIngDiffs = diffIngredientLines(
    prev.ingredients.map((i) => i.raw),
    curr.ingredients.map((i) => i.raw),
  );
  const hasIngChange = rawIngDiffs.some((d) => d.kind !== 'same');
  const procChanged =
    normalizeProcedureText(prev.procedure) !== normalizeProcedureText(curr.procedure);
  const procedureDiff = procChanged
    ? diffWords(prev.procedure, curr.procedure)
    : undefined;
  const procedureLineDiffs = procChanged
    ? diffProcedureLines(prev.procedure, curr.procedure)
    : undefined;

  if (
    !titleChange &&
    !optionalChange &&
    !makeAheadChange &&
    !timesChange &&
    !subRecipeChange &&
    !hasIngChange &&
    !procedureDiff
  ) {
    return undefined;
  }

  const unchangedProcedure =
    !procedureDiff && curr.procedure.trim() ? curr.procedure : undefined;

  return {
    groupId,
    kind: 'modified',
    title: stepDisplayLabel(curr, fallbackIdx),
    ...(titleChange ? { titleChange } : {}),
    ...(optionalChange ? { optionalChange } : {}),
    ...(makeAheadChange ? { makeAheadChange } : {}),
    ...(timesChange ? { timesChange } : {}),
    ...(subRecipeChange ? { subRecipeChange } : {}),
    ingredientDiffs: rawIngDiffs,
    ...(procedureDiff ? { procedureDiff } : {}),
    ...(procedureLineDiffs ? { procedureLineDiffs } : {}),
    ...(unchangedProcedure ? { unchangedProcedure } : {}),
  };
}
