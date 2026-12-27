/**
 * Defensive sanitizer for synced/imported RecipeRecord payloads, including
 * optional steps and embedded step-level recipe variants.
 */
import { isSafeId } from '$lib/recipe/variants';
import type {
  GroupTimes,
  IngredientItem,
  MakeAheadSpec,
  RecipeGroup,
  RecipeRecord,
  RecipeVariant,
  RecipeVariantInsertedStep,
  RecipeVariantStepOverride,
  SubRecipeRef,
} from '$lib/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_IMAGE_HASH_RE = /^[a-z0-9_-]{8,128}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeEquipmentList(value: unknown): string[] {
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

function sanitizeStepBody(value: unknown): RecipeVariantStepOverride | undefined {
  if (!isRecord(value)) return undefined;
  if (
    !Array.isArray(value.ingredients) ||
    typeof value.procedure !== 'string' ||
    !isRecord(value.times)
  ) {
    return undefined;
  }

  const out: RecipeVariantStepOverride = {
    ingredients: value.ingredients as IngredientItem[],
    procedure: value.procedure,
    times: value.times as GroupTimes,
  };
  if (typeof value.title === 'string') {
    out.title = value.title;
  }
  if (isRecord(value.makeAhead)) {
    out.makeAhead = value.makeAhead as MakeAheadSpec;
  }
  if (value.optional === true) {
    out.optional = true;
  }
  if (isRecord(value.subRecipe) && isSafeId(value.subRecipe.recipeId)) {
    const ref: SubRecipeRef = { recipeId: value.subRecipe.recipeId };
    if (isSafeId(value.subRecipe.variantId)) {
      ref.variantId = value.subRecipe.variantId;
    }
    if (
      typeof value.subRecipe.scale === 'number' &&
      Number.isFinite(value.subRecipe.scale) &&
      value.subRecipe.scale > 0 &&
      value.subRecipe.scale <= 20
    ) {
      ref.scale = value.subRecipe.scale;
    }
    out.subRecipe = ref;
  }
  return out;
}

function sanitizeGroup(value: unknown): RecipeGroup | undefined {
  if (!isRecord(value) || !isSafeId(value.id)) return undefined;
  const body = sanitizeStepBody(value);
  if (!body) return undefined;
  return { id: value.id, ...body };
}

function sanitizeVariant(value: unknown): RecipeVariant | undefined {
  if (!isRecord(value) || !isSafeId(value.id)) return undefined;
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name) return undefined;

  const equipment = sanitizeEquipmentList(value.equipment);

  const overrides: Record<string, RecipeVariantStepOverride> = {};
  if (isRecord(value.overrides)) {
    for (const [baseId, rawOverride] of Object.entries(value.overrides)) {
      if (!isSafeId(baseId)) continue;
      const cleanOverride = sanitizeStepBody(rawOverride);
      if (cleanOverride) {
        overrides[baseId] = cleanOverride;
      }
    }
  }

  const skippedGroupIds: string[] = [];
  if (Array.isArray(value.skippedGroupIds)) {
    const seenSkipped = new Set<string>();
    for (const rawId of value.skippedGroupIds) {
      if (!isSafeId(rawId) || seenSkipped.has(rawId)) continue;
      seenSkipped.add(rawId);
      skippedGroupIds.push(rawId);
      delete overrides[rawId];
    }
  }

  const insertedGroups: RecipeVariantInsertedStep[] = [];
  if (Array.isArray(value.insertedGroups)) {
    const seenInserted = new Set<string>();
    for (const rawIns of value.insertedGroups) {
      if (!isRecord(rawIns)) continue;
      const anchor = rawIns.afterGroupId;
      if (anchor !== null && !isSafeId(anchor)) continue;
      const group = sanitizeGroup(rawIns.group);
      if (!group || seenInserted.has(group.id)) continue;
      seenInserted.add(group.id);
      insertedGroups.push({ afterGroupId: anchor, group });
    }
  }

  return {
    id: value.id,
    name,
    ...(equipment.length > 0 ? { equipment } : {}),
    overrides,
    skippedGroupIds,
    insertedGroups,
  };
}

export function sanitizeRecipe(value: unknown): RecipeRecord | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.id !== 'string' ||
    !UUID_RE.test(value.id) ||
    typeof value.updatedAt !== 'number' ||
    !Number.isFinite(value.updatedAt) ||
    typeof value.name !== 'string' ||
    !Array.isArray(value.groups) ||
    !Array.isArray(value.equipment) ||
    !isRecord(value.yield) ||
    typeof value.yield.min !== 'number' ||
    !Number.isFinite(value.yield.min)
  ) {
    return undefined;
  }

  const copy = { ...(value as unknown as RecipeRecord) };

  if ('editedAt' in copy) {
    if (
      typeof value.editedAt === 'number' &&
      Number.isFinite(value.editedAt) &&
      value.editedAt > 0
    ) {
      copy.editedAt = value.editedAt;
    } else {
      delete copy.editedAt;
    }
  }

  if ('deletedAt' in copy) {
    if (typeof value.deletedAt === 'number' && Number.isFinite(value.deletedAt)) {
      copy.deletedAt = value.deletedAt;
    } else {
      delete copy.deletedAt;
    }
  }

  if ('imageHash' in copy) {
    if (typeof value.imageHash === 'string' && SAFE_IMAGE_HASH_RE.test(value.imageHash)) {
      copy.imageHash = value.imageHash;
    } else {
      delete copy.imageHash;
    }
  }

  const seenGroups = new Set<string>();
  const groups: RecipeGroup[] = [];
  for (const rawGroup of value.groups) {
    const clean = sanitizeGroup(rawGroup);
    if (!clean || seenGroups.has(clean.id)) continue;
    seenGroups.add(clean.id);
    groups.push(clean);
  }
  copy.groups = groups;

  if (Array.isArray(value.variants)) {
    const seenVariants = new Set<string>();
    const variants: RecipeVariant[] = [];
    for (const rawVar of value.variants) {
      const cleanVar = sanitizeVariant(rawVar);
      if (!cleanVar || seenVariants.has(cleanVar.id)) continue;
      seenVariants.add(cleanVar.id);
      variants.push(cleanVar);
    }
    if (variants.length > 0) {
      copy.variants = variants;
    } else {
      delete copy.variants;
    }
  } else if ('variants' in copy) {
    delete copy.variants;
  }

  return copy;
}
