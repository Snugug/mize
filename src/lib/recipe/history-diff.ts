/**
 * Pure semantic diff engine comparing two RecipeSnapshots across metadata,
 * equipment, photos, base steps, sub-recipes, and embedded variants.
 */
import { scaleYield } from '$lib/nlp';
import type { RecipeRecord, RecipeSnapshot } from '$lib/types';
import {
  buildStepSnapshotMeta,
  diffEquipmentLists,
  diffStepBodies,
  formatMakeAheadSummary,
  formatSubRecipeLabel,
  formatTimesSummary,
  stepDisplayLabel,
  type ListDiff,
  type StepDiff,
  type StepSnapshotMeta,
} from './history-diff-steps';
import { diffVariant, type VariantDiff } from './history-diff-variants';
import {
  collapseUnchangedIngredientDiffs,
  computeMovedGroupIds,
  diffIngredientLines,
  diffWords,
  type CollapsedIngredientDiffItem,
  type IngredientLineDiff,
  type TextDiffSegment,
} from './history-diff-text';

export {
  buildStepSnapshotMeta,
  collapseUnchangedIngredientDiffs,
  computeMovedGroupIds,
  diffIngredientLines,
  diffWords,
  formatMakeAheadSummary,
  formatSubRecipeLabel,
  formatTimesSummary,
  type CollapsedIngredientDiffItem,
  type IngredientLineDiff,
  type ListDiff,
  type StepDiff,
  type StepSnapshotMeta,
  type TextDiffSegment,
  type VariantDiff,
};

export type DiffCategory =
  | 'Initial'
  | 'Title'
  | 'Source'
  | 'Yield'
  | 'Difficulty'
  | 'Photo'
  | 'Equipment'
  | 'Ingredients'
  | 'Steps'
  | 'Variants'
  | 'Note';

export interface MetaFieldDiff {
  field: 'name' | 'source' | 'yield' | 'difficulty';
  label: string;
  before: string;
  after: string;
}

export interface PhotoDiff {
  kind: 'added' | 'changed' | 'removed';
  beforeHash?: string;
  afterHash?: string;
}

export interface RecipeDiffResult {
  isInitial: boolean;
  categories: DiffCategory[];
  metaChanges: MetaFieldDiff[];
  equipmentDiff?: ListDiff;
  photoDiff?: PhotoDiff;
  stepChanges: StepDiff[];
  variantChanges: VariantDiff[];
}

function diffMetaFields(
  prev: RecipeSnapshot,
  curr: RecipeSnapshot,
): MetaFieldDiff[] {
  const out: MetaFieldDiff[] = [];
  if (prev.name.trim() !== curr.name.trim()) {
    out.push({ field: 'name', label: 'Name', before: prev.name.trim(), after: curr.name.trim() });
  }
  if (prev.source.trim() !== curr.source.trim()) {
    out.push({ field: 'source', label: 'Source', before: prev.source.trim(), after: curr.source.trim() });
  }
  const prevYield = scaleYield({ ...prev.yield, unit: prev.yield.unit.trim() }, 1);
  const currYield = scaleYield({ ...curr.yield, unit: curr.yield.unit.trim() }, 1);
  if (prevYield !== currYield) {
    out.push({ field: 'yield', label: 'Yield', before: prevYield, after: currYield });
  }
  if (prev.difficulty !== curr.difficulty) {
    out.push({ field: 'difficulty', label: 'Difficulty', before: prev.difficulty, after: curr.difficulty });
  }
  return out;
}

function diffPhoto(
  prevHash?: string,
  currHash?: string,
): PhotoDiff | undefined {
  if ((prevHash ?? '') === (currHash ?? '')) return undefined;
  if (!prevHash && currHash) return { kind: 'added', afterHash: currHash };
  if (prevHash && !currHash) return { kind: 'removed', beforeHash: prevHash };
  return { kind: 'changed', beforeHash: prevHash, afterHash: currHash };
}

export function diffRecipeSnapshots(
  prev: RecipeSnapshot | undefined,
  curr: RecipeSnapshot,
  recipeMap?: ReadonlyMap<string, RecipeRecord>,
): RecipeDiffResult {
  if (!prev) {
    return {
      isInitial: true,
      categories: ['Initial'],
      metaChanges: [],
      stepChanges: [],
      variantChanges: [],
    };
  }

  const metaChanges = diffMetaFields(prev, curr);
  const equipmentDiff = diffEquipmentLists(prev.equipment, curr.equipment);
  const photoDiff = diffPhoto(prev.imageHash, curr.imageHash);

  const prevGroupMap = new Map(prev.groups.map((g, idx) => [g.id, { group: g, idx }]));
  const currGroupMap = new Map(curr.groups.map((g, idx) => [g.id, { group: g, idx }]));
  const movedIds = computeMovedGroupIds(
    prev.groups.map((g) => g.id),
    curr.groups.map((g) => g.id),
  );

  const stepChanges: StepDiff[] = [];
  curr.groups.forEach((currGroup, currIdx) => {
    const prevEntry = prevGroupMap.get(currGroup.id);
    if (!prevEntry) {
      stepChanges.push({
        groupId: currGroup.id,
        kind: 'added',
        title: stepDisplayLabel(currGroup, currIdx),
        stepNumberAfter: currIdx + 1,
        ingredientDiffs: [],
        addedSnapshot: currGroup,
        snapshotMeta: buildStepSnapshotMeta(currGroup, recipeMap),
      });
      return;
    }
    const mod = diffStepBodies(currGroup.id, prevEntry.group, currGroup, currIdx, recipeMap);
    const moved = movedIds.has(currGroup.id);
    if (mod) {
      if (moved) {
        mod.stepNumberBefore = prevEntry.idx + 1;
        mod.stepNumberAfter = currIdx + 1;
      }
      stepChanges.push(mod);
    } else if (moved) {
      stepChanges.push({
        groupId: currGroup.id,
        kind: 'reordered',
        title: stepDisplayLabel(currGroup, currIdx),
        stepNumberBefore: prevEntry.idx + 1,
        stepNumberAfter: currIdx + 1,
        ingredientDiffs: [],
      });
    }
  });

  prev.groups.forEach((prevGroup, prevIdx) => {
    if (!currGroupMap.has(prevGroup.id)) {
      stepChanges.push({
        groupId: prevGroup.id,
        kind: 'removed',
        title: stepDisplayLabel(prevGroup, prevIdx),
        stepNumberBefore: prevIdx + 1,
        ingredientDiffs: [],
        removedSnapshot: prevGroup,
        snapshotMeta: buildStepSnapshotMeta(prevGroup, recipeMap),
      });
    }
  });

  const prevVarMap = new Map((prev.variants ?? []).map((v) => [v.id, v]));
  const currVarMap = new Map((curr.variants ?? []).map((v) => [v.id, v]));
  const variantChanges: VariantDiff[] = [];

  for (const v of curr.variants ?? []) {
    const prevV = prevVarMap.get(v.id);
    if (!prevV) {
      variantChanges.push({
        variantId: v.id,
        kind: 'added',
        name: v.name.trim(),
        skippedChanges: [],
        stepChanges: [],
        anchorChanges: [],
      });
    } else {
      const mod = diffVariant(prevV, v, prev.groups, curr.groups, recipeMap);
      if (mod) variantChanges.push(mod);
    }
  }
  for (const v of prev.variants ?? []) {
    if (!currVarMap.has(v.id)) {
      variantChanges.push({
        variantId: v.id,
        kind: 'removed',
        name: v.name.trim(),
        skippedChanges: [],
        stepChanges: [],
        anchorChanges: [],
      });
    }
  }

  const categories: DiffCategory[] = [];
  for (const m of metaChanges) {
    if (m.field === 'name') categories.push('Title');
    else if (m.field === 'source') categories.push('Source');
    else if (m.field === 'yield') categories.push('Yield');
    else if (m.field === 'difficulty') categories.push('Difficulty');
  }
  if (photoDiff) categories.push('Photo');
  if (equipmentDiff) categories.push('Equipment');
  const hasIngDiff = stepChanges.some(
    (s) =>
      s.ingredientDiffs.some((d) => d.kind !== 'same') ||
      (s.kind === 'added' && (s.addedSnapshot?.ingredients.length ?? 0) > 0) ||
      (s.kind === 'removed' && (s.removedSnapshot?.ingredients.length ?? 0) > 0),
  );
  if (hasIngDiff) categories.push('Ingredients');
  const hasStepNonIng = stepChanges.some(
    (s) =>
      s.kind !== 'modified' ||
      Boolean(
        s.titleChange ||
          s.optionalChange ||
          s.makeAheadChange ||
          s.timesChange ||
          s.subRecipeChange ||
          s.procedureDiff ||
          s.stepNumberBefore !== undefined,
      ),
  );
  if (hasStepNonIng) categories.push('Steps');
  if (variantChanges.length > 0) categories.push('Variants');
  if (categories.length === 0) categories.push('Note');

  return {
    isInitial: false,
    categories,
    metaChanges,
    ...(equipmentDiff ? { equipmentDiff } : {}),
    ...(photoDiff ? { photoDiff } : {}),
    stepChanges,
    variantChanges,
  };
}
