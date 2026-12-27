/**
 * Variant-level semantic diff helper (overrides, skips, insertions, anchors,
 * renames, equipment) for recipe change history.
 */
import type { RecipeGroup, RecipeRecord, RecipeVariant } from '$lib/types';
import {
  buildStepSnapshotMeta,
  diffEquipmentLists,
  diffStepBodies,
  stepDisplayLabel,
  type ListDiff,
  type StepDiff,
} from './history-diff-steps';
import { computeMovedGroupIds } from './history-diff-text';

export interface VariantDiff {
  variantId: string;
  kind: 'added' | 'removed' | 'modified';
  name: string;
  nameChange?: { before: string; after: string };
  equipmentDiff?: ListDiff;
  skippedChanges: { kind: 'skipped' | 'restored'; stepLabel: string }[];
  stepChanges: StepDiff[];
  anchorChanges: { stepLabel: string; beforeAnchor: string; afterAnchor: string }[];
}

function anchorLabel(
  afterGroupId: string | null,
  groups: readonly RecipeGroup[],
): string {
  if (afterGroupId === null) return 'Start of recipe';
  const idx = groups.findIndex((g) => g.id === afterGroupId);
  if (idx === -1) return 'End of recipe';
  return `After ${stepDisplayLabel(groups[idx], idx)}`;
}

export function diffVariant(
  prev: RecipeVariant,
  curr: RecipeVariant,
  prevBaseGroups: readonly RecipeGroup[],
  currBaseGroups: readonly RecipeGroup[],
  recipeMap?: ReadonlyMap<string, RecipeRecord>,
): VariantDiff | undefined {
  const nameChange =
    prev.name.trim() !== curr.name.trim()
      ? { before: prev.name.trim(), after: curr.name.trim() }
      : undefined;
  const equipmentDiff = diffEquipmentLists(prev.equipment, curr.equipment);

  const labelBaseStep = (id: string): string => {
    const cIdx = currBaseGroups.findIndex((g) => g.id === id);
    if (cIdx !== -1) return stepDisplayLabel(currBaseGroups[cIdx], cIdx);
    const pIdx = prevBaseGroups.findIndex((g) => g.id === id);
    if (pIdx !== -1) return stepDisplayLabel(prevBaseGroups[pIdx], pIdx);
    return 'Base step';
  };

  const prevSkip = new Set(prev.skippedGroupIds);
  const currSkip = new Set(curr.skippedGroupIds);
  const skippedChanges: VariantDiff['skippedChanges'] = [];
  for (const id of currSkip) {
    if (!prevSkip.has(id)) {
      skippedChanges.push({ kind: 'skipped', stepLabel: labelBaseStep(id) });
    }
  }
  for (const id of prevSkip) {
    if (!currSkip.has(id)) {
      skippedChanges.push({ kind: 'restored', stepLabel: labelBaseStep(id) });
    }
  }

  const stepChanges: StepDiff[] = [];
  const allOverrideIds = new Set([
    ...Object.keys(prev.overrides),
    ...Object.keys(curr.overrides),
  ]);
  for (const baseId of allOverrideIds) {
    const pOv = prev.overrides[baseId];
    const cOv = curr.overrides[baseId];
    if (!pOv && cOv) {
      stepChanges.push({
        groupId: baseId,
        kind: 'added',
        title: `Override: ${stepDisplayLabel(cOv)}`,
        ingredientDiffs: [],
        addedSnapshot: { id: baseId, ...cOv },
        snapshotMeta: buildStepSnapshotMeta(cOv, recipeMap),
      });
    } else if (pOv && !cOv) {
      stepChanges.push({
        groupId: baseId,
        kind: 'removed',
        title: `Reset override: ${labelBaseStep(baseId)}`,
        ingredientDiffs: [],
        removedSnapshot: { id: baseId, ...pOv },
        snapshotMeta: buildStepSnapshotMeta(pOv, recipeMap),
      });
    } else if (pOv && cOv) {
      const mod = diffStepBodies(baseId, pOv, cOv, undefined, recipeMap);
      if (mod) stepChanges.push(mod);
    }
  }

  const prevInsMap = new Map(
    prev.insertedGroups.map((ins, idx) => [ins.group.id, { ins, idx }]),
  );
  const currInsMap = new Map(
    curr.insertedGroups.map((ins, idx) => [ins.group.id, { ins, idx }]),
  );
  const anchorChanges: VariantDiff['anchorChanges'] = [];
  const movedIns = computeMovedGroupIds(
    prev.insertedGroups.map((i) => i.group.id),
    curr.insertedGroups.map((i) => i.group.id),
  );

  for (const { ins, idx } of currInsMap.values()) {
    const prevEntry = prevInsMap.get(ins.group.id);
    if (!prevEntry) {
      stepChanges.push({
        groupId: ins.group.id,
        kind: 'added',
        title: stepDisplayLabel(ins.group, idx),
        ingredientDiffs: [],
        addedSnapshot: ins.group,
        snapshotMeta: buildStepSnapshotMeta(ins.group, recipeMap),
      });
      continue;
    }
    const mod = diffStepBodies(
      ins.group.id,
      prevEntry.ins.group,
      ins.group,
      idx,
      recipeMap,
    );
    const movedAnchor = prevEntry.ins.afterGroupId !== ins.afterGroupId;
    if (movedAnchor) {
      anchorChanges.push({
        stepLabel: stepDisplayLabel(ins.group, idx),
        beforeAnchor: anchorLabel(prevEntry.ins.afterGroupId, prevBaseGroups),
        afterAnchor: anchorLabel(ins.afterGroupId, currBaseGroups),
      });
    }
    const movedOrder = movedIns.has(ins.group.id);
    if (mod) {
      if (movedOrder) {
        mod.stepNumberBefore = prevEntry.idx + 1;
        mod.stepNumberAfter = idx + 1;
      }
      stepChanges.push(mod);
    } else if (movedOrder && !movedAnchor) {
      stepChanges.push({
        groupId: ins.group.id,
        kind: 'reordered',
        title: stepDisplayLabel(ins.group, idx),
        stepNumberBefore: prevEntry.idx + 1,
        stepNumberAfter: idx + 1,
        ingredientDiffs: [],
      });
    }
  }

  for (const { ins, idx } of prevInsMap.values()) {
    if (!currInsMap.has(ins.group.id)) {
      stepChanges.push({
        groupId: ins.group.id,
        kind: 'removed',
        title: stepDisplayLabel(ins.group, idx),
        ingredientDiffs: [],
        removedSnapshot: ins.group,
        snapshotMeta: buildStepSnapshotMeta(ins.group, recipeMap),
      });
    }
  }

  if (
    !nameChange &&
    !equipmentDiff &&
    skippedChanges.length === 0 &&
    stepChanges.length === 0 &&
    anchorChanges.length === 0
  ) {
    return undefined;
  }

  return {
    variantId: curr.id,
    kind: 'modified',
    name: curr.name.trim(),
    ...(nameChange ? { nameChange } : {}),
    ...(equipmentDiff ? { equipmentDiff } : {}),
    skippedChanges,
    stepChanges,
    anchorChanges,
  };
}
