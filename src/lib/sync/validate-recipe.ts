/**
 * Defensive sanitizer for synced/imported RecipeRecord payloads, including
 * optional steps, embedded step-level recipe variants, and revision history.
 */
import { isValidTimestamp } from '$lib/recipe/history';
import { isSafeId } from '$lib/recipe/variants';
import type {
  IngredientItem,
  RecipeGroup,
  RecipeRecord,
  RecipeVariant,
  RecipeVariantInsertedStep,
  RecipeVariantStepOverride,
  SubRecipeRef,
} from '$lib/types';
import {
  sanitizeDifficulty,
  sanitizeEquipmentList,
  sanitizeGroupTimes,
  sanitizeIngredient,
  sanitizeMakeAhead,
  sanitizeYield,
} from './validate-recipe-fields';
import { sanitizeRecipeHistory } from './validate-recipe-history';

export {
  sanitizeDifficulty,
  sanitizeEquipmentList,
  sanitizeGroupTimes,
  sanitizeIngredient,
  sanitizeMakeAhead,
  sanitizeYield,
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_IMAGE_HASH_RE = /^[a-z0-9_-]{8,128}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

  const ingredients = value.ingredients
    .map((ing) => sanitizeIngredient(ing))
    .filter((i): i is IngredientItem => i !== undefined);

  const out: RecipeVariantStepOverride = {
    ingredients,
    procedure: value.procedure,
    times: sanitizeGroupTimes(value.times),
  };
  if (typeof value.title === 'string') {
    out.title = value.title;
  }
  const makeAhead = sanitizeMakeAhead(value.makeAhead);
  if (makeAhead) {
    out.makeAhead = makeAhead;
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

export function sanitizeGroup(value: unknown): RecipeGroup | undefined {
  if (!isRecord(value) || !isSafeId(value.id)) return undefined;
  const body = sanitizeStepBody(value);
  if (!body) return undefined;
  return { id: value.id, ...body };
}

export function sanitizeVariant(value: unknown): RecipeVariant | undefined {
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
    const seenInserted = new Set<string>([
      ...Object.keys(overrides),
      ...skippedGroupIds,
    ]);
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
  const cleanYield = sanitizeYield(value.yield);
  if (
    typeof value.id !== 'string' ||
    !UUID_RE.test(value.id) ||
    !isValidTimestamp(value.updatedAt) ||
    typeof value.name !== 'string' ||
    !Array.isArray(value.groups) ||
    !Array.isArray(value.equipment) ||
    !cleanYield
  ) {
    return undefined;
  }

  const copy = { ...(value as unknown as RecipeRecord) };
  copy.source = typeof value.source === 'string' ? value.source : '';
  copy.yield = cleanYield;
  copy.difficulty = sanitizeDifficulty(value.difficulty);
  copy.equipment = sanitizeEquipmentList(value.equipment);

  if ('imageHash' in copy) {
    const rawHash = typeof value.imageHash === 'string' ? value.imageHash.trim() : '';
    if (
      SAFE_IMAGE_HASH_RE.test(rawHash) &&
      !Object.hasOwn(Object.prototype, rawHash)
    ) {
      copy.imageHash = rawHash;
    } else {
      delete copy.imageHash;
    }
  }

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
    if (isValidTimestamp(value.deletedAt)) {
      copy.deletedAt = value.deletedAt;
    } else {
      delete copy.deletedAt;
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

  if (copy.deletedAt !== undefined) {
    delete copy.history;
  } else {
    const cleanHistory = sanitizeRecipeHistory(value.history, {
      sanitizeGroup,
      sanitizeVariant,
    });
    if (cleanHistory) {
      copy.history = cleanHistory;
    } else {
      delete copy.history;
    }
  }

  return copy;
}
