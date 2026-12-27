/**
 * Pure composite-key helpers, variant resolution, and search matching for
 * embedded step-level recipe variants and optional steps.
 */
import type {
  RecipeGroup,
  RecipeRecord,
  RecipeVariant,
  RecipeVariantStepOverride,
} from '$lib/types';

export const VARIANT_KEY_SEP = '::';
export const SAFE_ID_RE = /^[a-z0-9-]+$/i;

export function isSafeId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    SAFE_ID_RE.test(value) &&
    !Object.hasOwn(Object.prototype, value)
  );
}

export function recipeEntryKey(recipeId: string, variantId?: string): string {
  return variantId ? `${recipeId}${VARIANT_KEY_SEP}${variantId}` : recipeId;
}

export function parseRecipeEntryKey(key: string): {
  recipeId: string;
  variantId?: string;
} {
  const idx = key.indexOf(VARIANT_KEY_SEP);
  if (idx === -1) return { recipeId: key };
  return {
    recipeId: key.slice(0, idx),
    variantId: key.slice(idx + VARIANT_KEY_SEP.length) || undefined,
  };
}

/**
 * Parse a planner task ID of the form "<entryKey>:<groupId>" (or "reheat:<entryKey>:<groupId>").
 * Splits on the final colon because groupId never contains ':'.
 */
export function parsePlanTaskId(taskId: string): {
  isReheat: boolean;
  entryKey: string;
  groupId: string;
} {
  const isReheat = taskId.startsWith('reheat:');
  const body = isReheat ? taskId.slice('reheat:'.length) : taskId;
  const lastColon = body.lastIndexOf(':');
  if (lastColon === -1) return { isReheat, entryKey: body, groupId: '' };
  return {
    isReheat,
    entryKey: body.slice(0, lastColon),
    groupId: body.slice(lastColon + 1),
  };
}

export interface ResolvedRecipeVariant {
  /** Effective RecipeRecord containing only INCLUDED steps (for Shop, Hero metadata, Planner). */
  activeRecipe: RecipeRecord;
  /** All steps for this variant, including excluded optional steps (for CookTable header toggles). */
  allGroups: RecipeGroup[];
  /** Resolved variant object, or undefined when viewing base or when variantId is not found. */
  variant?: RecipeVariant;
  /** Display name for meals, prep plan, and grocery sources: "Base · Variant" or "Base". */
  displayName: string;
}

function mergeEquipment(
  baseEquipment: readonly string[],
  extraEquipment?: readonly string[],
): string[] {
  if (!extraEquipment || extraEquipment.length === 0) {
    return [...baseEquipment];
  }
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const item of [...baseEquipment, ...extraEquipment]) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
  }
  return merged;
}

function buildVariantGroups(
  baseGroups: readonly RecipeGroup[],
  variant: RecipeVariant,
): RecipeGroup[] {
  const allGroups: RecipeGroup[] = [];
  const skipped = new Set(variant.skippedGroupIds);
  const knownBaseIds = new Set(baseGroups.map((g) => g.id));

  for (const ins of variant.insertedGroups) {
    if (ins.afterGroupId === null) {
      allGroups.push(ins.group);
    }
  }

  for (const baseGroup of baseGroups) {
    if (!skipped.has(baseGroup.id)) {
      if (Object.hasOwn(variant.overrides, baseGroup.id)) {
        allGroups.push({
          id: baseGroup.id,
          ...variant.overrides[baseGroup.id],
        });
      } else {
        allGroups.push(baseGroup);
      }
    }

    for (const ins of variant.insertedGroups) {
      if (ins.afterGroupId === baseGroup.id) {
        allGroups.push(ins.group);
      }
    }
  }

  for (const ins of variant.insertedGroups) {
    if (ins.afterGroupId !== null && !knownBaseIds.has(ins.afterGroupId)) {
      allGroups.push(ins.group);
    }
  }

  return allGroups;
}

export function resolveRecipeVariant(
  base: RecipeRecord,
  variantId?: string,
  excludedOptionalGroupIds: readonly string[] = [],
): ResolvedRecipeVariant {
  const variant = variantId
    ? base.variants?.find((v) => v.id === variantId)
    : undefined;

  const allGroups = variant
    ? buildVariantGroups(base.groups, variant)
    : base.groups;

  const excludedSet =
    excludedOptionalGroupIds.length > 0
      ? new Set(excludedOptionalGroupIds)
      : undefined;

  const activeGroups = excludedSet
    ? allGroups.filter((g) => !(Boolean(g.optional) && excludedSet.has(g.id)))
    : allGroups;

  const mergedEquipment = mergeEquipment(base.equipment, variant?.equipment);
  const displayName = variant ? `${base.name} · ${variant.name}` : base.name;

  return {
    activeRecipe: {
      ...base,
      groups: activeGroups,
      equipment: mergedEquipment,
    },
    allGroups,
    variant,
    displayName,
  };
}

function groupMatchesNeedle(
  group: Pick<RecipeVariantStepOverride, 'title' | 'procedure' | 'ingredients'>,
  needle: string,
): boolean {
  if (group.title?.toLowerCase().includes(needle)) return true;
  if (group.procedure.toLowerCase().includes(needle)) return true;
  return group.ingredients.some((i) => i.raw.toLowerCase().includes(needle));
}

export function matchesVariantQuery(recipe: RecipeRecord, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle || !recipe.variants || recipe.variants.length === 0) {
    return false;
  }

  return recipe.variants.some((variant) => {
    if (variant.name.toLowerCase().includes(needle)) return true;
    if (variant.equipment?.some((eq) => eq.toLowerCase().includes(needle))) {
      return true;
    }
    const skipped = new Set(variant.skippedGroupIds);
    for (const [baseId, override] of Object.entries(variant.overrides)) {
      if (skipped.has(baseId)) continue;
      if (groupMatchesNeedle(override, needle)) return true;
    }
    return variant.insertedGroups.some((ins) =>
      groupMatchesNeedle(ins.group, needle),
    );
  });
}
