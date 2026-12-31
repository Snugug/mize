/**
 * Recursive sub-recipe resolution built on top of `resolveRecipeVariant`.
 * Expands referenced recipes (and variants) inline for Cook view, Hero metadata,
 * grocery aggregation, and meal prep planning while guarding against cycles.
 */
import { scaleYield, sumRecipeTimes } from '$lib/nlp';
import {
  detectCycle,
  formatScaleBadge,
  getBackReferences,
  hasAnySubRecipe,
} from '$lib/recipe/sub-recipe-graph';
import { resolveRecipeVariant } from '$lib/recipe/variants';
import type {
  GroupTimes,
  IngredientItem,
  RecipeGroup,
  RecipeRecord,
  SubRecipeRef,
} from '$lib/types';

export { detectCycle, formatScaleBadge, getBackReferences, hasAnySubRecipe };

export interface ResolvedSubStep {
  scopedId: string;
  group: RecipeGroup;
  subIndex: number;
  effectiveScale: number;
}

export interface ResolvedCookBlock {
  kind: 'inline' | 'sub-recipe';
  group: RecipeGroup;
  parentIndex: number;
  displayTitle: string;
  targetRecipe?: RecipeRecord;
  targetDisplayName?: string;
  ref?: SubRecipeRef;
  effectiveScale: number;
  scaledYieldLabel?: string;
  subSteps: ResolvedSubStep[];
  totalTimes?: GroupTimes;
  equipment: string[];
  missing?: boolean;
  missingVariant?: boolean;
  cycleBlocked?: boolean;
}

export interface ResolvedRecipeWithSubRecipes {
  displayName: string;
  variantFound: boolean;
  allGroups: RecipeGroup[];
  allBlocks: ResolvedCookBlock[];
  /** Active RecipeRecord with non-excluded sub-recipe steps expanded (scoped IDs, pre-scaled by ref.scale) and merged equipment. */
  activeRecipe: RecipeRecord;
  hasSubRecipes: boolean;
}

function scaleIngredientAmounts(
  item: IngredientItem,
  factor: number,
): IngredientItem {
  if (Math.abs(factor - 1) < 1e-6) return item;
  const scaled: IngredientItem = { ...item };
  if (item.scalable && item.amount) {
    scaled.amount = {
      min: item.amount.min * factor,
      ...(item.amount.max !== undefined ? { max: item.amount.max * factor } : {}),
    };
  }
  if (item.alternatives?.length) {
    scaled.alternatives = item.alternatives.map((alt) =>
      scaleIngredientAmounts(alt, factor),
    );
  }
  return scaled;
}

function scopeGroup(prefix: string, group: RecipeGroup): RecipeGroup {
  return {
    ...group,
    id: prefix,
    ingredients: group.ingredients.map((ing) => ({
      ...ing,
      id: `${prefix}__${ing.id}`,
    })),
  };
}

function expandSubGroups(
  target: RecipeRecord,
  variantId: string | undefined,
  prefix: string,
  relativeScale: number,
  parentScale: number,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
  visited: ReadonlySet<string>,
): {
  steps: ResolvedSubStep[];
  scaledGroups: RecipeGroup[];
  equipment: string[];
  displayName: string;
  missingVariant: boolean;
  yieldSpec: RecipeRecord['yield'];
} {
  const resolved = resolveRecipeVariant(target, variantId);
  const missingVariant = Boolean(variantId && !resolved.variant);
  const steps: ResolvedSubStep[] = [];
  const scaledGroups: RecipeGroup[] = [];
  const equipment = [...resolved.activeRecipe.equipment];

  for (const rawGroup of resolved.allGroups) {
    if (!rawGroup.subRecipe) {
      const scopedId = `${prefix}__${rawGroup.id}`;
      const scoped = scopeGroup(scopedId, rawGroup);
      steps.push({
        scopedId,
        group: scoped,
        subIndex: steps.length,
        effectiveScale: parentScale * relativeScale,
      });
      scaledGroups.push({
        ...scoped,
        ingredients: scoped.ingredients.map((ing) =>
          scaleIngredientAmounts(ing, relativeScale),
        ),
      });
      continue;
    }

    const nestedTarget = recipeMap.get(rawGroup.subRecipe.recipeId);
    if (!nestedTarget || visited.has(nestedTarget.id)) continue;
    const nextVisited = new Set(visited);
    nextVisited.add(nestedTarget.id);
    const nested = expandSubGroups(
      nestedTarget,
      rawGroup.subRecipe.variantId,
      `${prefix}__${rawGroup.id}`,
      relativeScale * (rawGroup.subRecipe.scale ?? 1),
      parentScale,
      recipeMap,
      nextVisited,
    );
    for (const s of nested.steps) {
      steps.push({ ...s, subIndex: steps.length });
    }
    scaledGroups.push(...nested.scaledGroups);
    equipment.push(...nested.equipment);
  }

  return {
    steps,
    scaledGroups,
    equipment,
    displayName: resolved.displayName,
    missingVariant,
    yieldSpec: resolved.activeRecipe.yield,
  };
}

export function resolveRecipeWithSubRecipes(
  recipe: RecipeRecord,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
  opts: {
    variantId?: string;
    parentScale?: number;
    excludedOptionalGroupIds?: readonly string[];
  } = {},
): ResolvedRecipeWithSubRecipes {
  const parentScale = opts.parentScale ?? 1;
  const excludedSet = new Set(opts.excludedOptionalGroupIds ?? []);
  const parentResolved = resolveRecipeVariant(
    recipe,
    opts.variantId,
    opts.excludedOptionalGroupIds ?? [],
  );

  let hasSubRecipes = false;
  const activeGroups: RecipeGroup[] = [];
  const equipSeen = new Set<string>();
  const equipment: string[] = [];
  const addEquip = (list: readonly string[]): void => {
    for (const item of list) {
      const trimmed = item.trim();
      const key = trimmed.toLowerCase();
      if (trimmed && !equipSeen.has(key)) {
        equipSeen.add(key);
        equipment.push(trimmed);
      }
    }
  };
  addEquip(parentResolved.activeRecipe.equipment);

  const allBlocks: ResolvedCookBlock[] = parentResolved.allGroups.map(
    (group, parentIndex) => {
      const isExcluded = Boolean(group.optional) && excludedSet.has(group.id);
      if (!group.subRecipe) {
        if (!isExcluded) activeGroups.push(group);
        return {
          kind: 'inline',
          group,
          parentIndex,
          displayTitle: group.title?.trim() || `Step ${parentIndex + 1}`,
          effectiveScale: parentScale,
          subSteps: [],
          equipment: [],
        };
      }

      hasSubRecipes = true;
      const ref = group.subRecipe;
      const refScale = ref.scale ?? 1;
      const effectiveScale = parentScale * refScale;
      const target = recipeMap.get(ref.recipeId);

      if (!target) {
        return {
          kind: 'sub-recipe',
          group,
          parentIndex,
          displayTitle: group.title?.trim() || 'Missing sub-recipe',
          ref,
          effectiveScale,
          subSteps: [],
          equipment: [],
          missing: true,
        };
      }

      if (detectCycle(recipe.id, target.id, recipeMap)) {
        return {
          kind: 'sub-recipe',
          group,
          parentIndex,
          displayTitle: group.title?.trim() || target.name,
          targetRecipe: target,
          targetDisplayName: target.name,
          ref,
          effectiveScale,
          subSteps: [],
          equipment: [],
          cycleBlocked: true,
        };
      }

      const visited = new Set([recipe.id, target.id]);
      const expanded = expandSubGroups(
        target,
        ref.variantId,
        group.id,
        refScale,
        parentScale,
        recipeMap,
        visited,
      );

      if (!isExcluded) {
        addEquip(expanded.equipment);
        activeGroups.push(...expanded.scaledGroups);
      }

      return {
        kind: 'sub-recipe',
        group,
        parentIndex,
        displayTitle: group.title?.trim() || expanded.displayName,
        targetRecipe: target,
        targetDisplayName: expanded.displayName,
        ref,
        effectiveScale,
        scaledYieldLabel: scaleYield(expanded.yieldSpec, effectiveScale),
        subSteps: expanded.steps,
        totalTimes: sumRecipeTimes(expanded.steps.map((s) => s.group)),
        equipment: expanded.equipment,
        missingVariant: expanded.missingVariant,
      };
    },
  );

  return {
    displayName: parentResolved.displayName,
    variantFound: !opts.variantId || Boolean(parentResolved.variant),
    allGroups: parentResolved.allGroups,
    allBlocks,
    activeRecipe: {
      ...parentResolved.activeRecipe,
      equipment,
      groups: activeGroups,
    },
    hasSubRecipes,
  };
}
