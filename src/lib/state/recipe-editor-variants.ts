/**
 * Pure variant mutation, base-step deletion re-anchoring, and commit-save
 * normalization helpers for RecipeEditorController.
 */
import type {
  MakeAheadSpec,
  RecipeGroup,
  RecipeVariant,
  RecipeVariantStepOverride,
  SubRecipeRef,
  TimeSpan,
} from '$lib/types';

export function parseEquipmentList(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of input.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function dedupeEquipment(items?: readonly string[]): string[] {
  if (!items || items.length === 0) return [];
  return parseEquipmentList(items.join(','));
}

function clonePlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function normalizeTextLines(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .join('\n');
}

function sameTimeSpan(a?: TimeSpan, b?: TimeSpan): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.minMinutes === b.minMinutes && a.maxMinutes === b.maxMinutes;
}

function sameMakeAhead(a?: MakeAheadSpec, b?: MakeAheadSpec): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.daysAhead === b.daysAhead &&
    (a.note ?? '').trimEnd() === (b.note ?? '').trimEnd()
  );
}

function sameSubRecipe(a?: SubRecipeRef, b?: SubRecipeRef): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.recipeId === b.recipeId &&
    (a.variantId ?? '') === (b.variantId ?? '') &&
    Math.abs((a.scale ?? 1) - (b.scale ?? 1)) < 1e-6
  );
}

/**
 * Returns true when a variant step override is identical to its base step
 * after ignoring blank/trailing newlines and trailing whitespace.
 */
export function isOverrideEquivalentToBase(
  override: RecipeVariantStepOverride,
  base: RecipeGroup,
): boolean {
  return (
    (override.title ?? '').trimEnd() === (base.title ?? '').trimEnd() &&
    Boolean(override.optional) === Boolean(base.optional) &&
    sameSubRecipe(override.subRecipe, base.subRecipe) &&
    normalizeTextLines(override.ingredients.map((i) => i.raw).join('\n')) ===
      normalizeTextLines(base.ingredients.map((i) => i.raw).join('\n')) &&
    normalizeTextLines(override.procedure) ===
      normalizeTextLines(base.procedure) &&
    sameTimeSpan(override.times.active, base.times.active) &&
    sameTimeSpan(override.times.inactive, base.times.inactive) &&
    sameTimeSpan(override.times.rest, base.times.rest) &&
    sameMakeAhead(override.makeAhead, base.makeAhead)
  );
}

export function toStepOverride(group: RecipeGroup): RecipeVariantStepOverride {
  const override: RecipeVariantStepOverride = {
    ingredients: clonePlain(group.ingredients),
    procedure: group.procedure,
    times: clonePlain(group.times),
  };
  if (group.title !== undefined) override.title = group.title;
  if (group.makeAhead !== undefined) {
    override.makeAhead = clonePlain(group.makeAhead);
  }
  if (group.optional === true) override.optional = true;
  if (group.subRecipe !== undefined) {
    override.subRecipe = clonePlain(group.subRecipe);
  }
  return override;
}

export function createVariantRecord(
  name: string,
  equipmentInput?: string,
): RecipeVariant {
  const equipment = equipmentInput ? parseEquipmentList(equipmentInput) : [];
  return {
    id: crypto.randomUUID(),
    name: name.trim() || 'Variant',
    ...(equipment.length > 0 ? { equipment } : {}),
    overrides: {},
    skippedGroupIds: [],
    insertedGroups: [],
  };
}

function mapVariant(
  variants: readonly RecipeVariant[],
  variantId: string,
  updater: (variant: RecipeVariant) => RecipeVariant,
): RecipeVariant[] {
  return variants.map((v) => (v.id === variantId ? updater(v) : v));
}

export function renameVariantInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  name: string,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => ({ ...v, name }));
}

export function setVariantEquipmentInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  equipmentInput: string,
): RecipeVariant[] {
  const equipment = parseEquipmentList(equipmentInput);
  return mapVariant(variants, variantId, (v) => {
    const next: RecipeVariant = { ...v };
    if (equipment.length > 0) next.equipment = equipment;
    else delete next.equipment;
    return next;
  });
}

export function deleteVariantInList(
  variants: readonly RecipeVariant[],
  variantId: string,
): RecipeVariant[] {
  return variants.filter((v) => v.id !== variantId);
}

export function customizeBaseStepInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  baseGroup: RecipeGroup,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => ({
    ...v,
    overrides: {
      ...v.overrides,
      [baseGroup.id]: toStepOverride(baseGroup),
    },
    skippedGroupIds: v.skippedGroupIds.filter((id) => id !== baseGroup.id),
  }));
}

export function updateVariantOverrideInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  baseGroupId: string,
  nextGroup: RecipeGroup,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => ({
    ...v,
    overrides: {
      ...v.overrides,
      [baseGroupId]: toStepOverride(nextGroup),
    },
  }));
}

export function resetVariantOverrideInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  baseGroupId: string,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => {
    const overrides = { ...v.overrides };
    delete overrides[baseGroupId];
    return { ...v, overrides };
  });
}

export function skipBaseStepInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  baseGroupId: string,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => {
    const overrides = { ...v.overrides };
    delete overrides[baseGroupId];
    const skippedGroupIds = v.skippedGroupIds.includes(baseGroupId)
      ? v.skippedGroupIds
      : [...v.skippedGroupIds, baseGroupId];
    return { ...v, overrides, skippedGroupIds };
  });
}

export function restoreBaseStepInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  baseGroupId: string,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => ({
    ...v,
    skippedGroupIds: v.skippedGroupIds.filter((id) => id !== baseGroupId),
  }));
}

export function insertVariantStepInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  afterGroupId: string | null,
  newGroup: RecipeGroup,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => ({
    ...v,
    insertedGroups: [...v.insertedGroups, { afterGroupId, group: newGroup }],
  }));
}

export function updateInsertedStepInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  groupId: string,
  nextGroup: RecipeGroup,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => ({
    ...v,
    insertedGroups: v.insertedGroups.map((ins) =>
      ins.group.id === groupId ? { ...ins, group: nextGroup } : ins,
    ),
  }));
}

export function removeInsertedStepInList(
  variants: readonly RecipeVariant[],
  variantId: string,
  groupId: string,
): RecipeVariant[] {
  return mapVariant(variants, variantId, (v) => ({
    ...v,
    insertedGroups: v.insertedGroups.filter((ins) => ins.group.id !== groupId),
  }));
}

export function pruneVariantsForRemovedBaseGroup(
  variants: readonly RecipeVariant[],
  baseGroups: readonly RecipeGroup[],
  removedGroupId: string,
): RecipeVariant[] {
  if (variants.length === 0) return [];
  const idx = baseGroups.findIndex((g) => g.id === removedGroupId);
  const precedingAnchor = idx > 0 ? baseGroups[idx - 1].id : null;

  return variants.map((v) => {
    const overrides = { ...v.overrides };
    delete overrides[removedGroupId];
    return {
      ...v,
      overrides,
      skippedGroupIds: v.skippedGroupIds.filter((id) => id !== removedGroupId),
      insertedGroups: v.insertedGroups.map((ins) =>
        ins.afterGroupId === removedGroupId
          ? { ...ins, afterGroupId: precedingAnchor }
          : ins,
      ),
    };
  });
}

function isInsertedStepNonEmpty(group: RecipeGroup): boolean {
  return (
    Boolean(group.subRecipe) ||
    Boolean(group.title?.trim()) ||
    group.ingredients.length > 0 ||
    group.procedure.trim().length > 0
  );
}

export function normalizeVariantsForSave(
  variants: readonly RecipeVariant[],
  originalBaseGroups: readonly RecipeGroup[],
  survivingBaseGroups: readonly RecipeGroup[],
): RecipeVariant[] {
  if (variants.length === 0) return [];

  const survivingIds = new Set(survivingBaseGroups.map((g) => g.id));
  const survivingById = new Map(survivingBaseGroups.map((g) => [g.id, g]));
  let workingGroups = [...originalBaseGroups];
  let workingVariants: RecipeVariant[] = variants.map((v) => clonePlain(v));

  for (const group of originalBaseGroups) {
    if (!survivingIds.has(group.id)) {
      workingVariants = pruneVariantsForRemovedBaseGroup(
        workingVariants,
        workingGroups,
        group.id,
      );
      workingGroups = workingGroups.filter((g) => g.id !== group.id);
    }
  }

  return workingVariants.map((v) => {
    const equipment = dedupeEquipment(v.equipment);
    const overrides: Record<string, RecipeVariantStepOverride> = {};
    for (const [groupId, ov] of Object.entries(v.overrides)) {
      const baseGroup = survivingById.get(groupId);
      if (baseGroup && !isOverrideEquivalentToBase(ov, baseGroup)) {
        overrides[groupId] = ov;
      }
    }
    const skippedGroupIds = v.skippedGroupIds.filter((id) =>
      survivingIds.has(id),
    );
    const insertedGroups = v.insertedGroups.filter((ins) =>
      isInsertedStepNonEmpty(ins.group),
    );

    return {
      id: v.id,
      name: v.name.trim() || 'Variant',
      ...(equipment.length > 0 ? { equipment } : {}),
      overrides,
      skippedGroupIds,
      insertedGroups,
    };
  });
}
