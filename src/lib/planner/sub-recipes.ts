/**
 * Meal Prep Plan expansion for recipes that reference sub-recipes.
 * Built directly on Mize's real `buildPrepPlan`:
 * - Standalone sub-recipes schedule their own make-ahead windows freely.
 * - Any Day-0 sub-recipe tail automatically finishes before the earliest
 *   downstream step in its parent recipe(s).
 * - Shared sub-recipes (same recipe + variant used by 2+ dishes in the meal)
 *   can be combined into a single scaled prep batch.
 */
import { buildPrepPlan } from '$lib/planner';
import {
  scheduleExpandedTracks,
  type SubTrackConstraint,
} from '$lib/planner/sub-recipe-schedule';
import type { PrepPlan } from '$lib/planner/types';
import {
  formatScaleBadge,
  resolveRecipeWithSubRecipes,
} from '$lib/recipe/sub-recipes';
import { recipeEntryKey } from '$lib/recipe/variants';
import type { MealRecord, RecipeGroup, RecipeRecord } from '$lib/types';

export interface SharedSubBatchInfo {
  key: string;
  name: string;
  totalScale: number;
  scaleBadge: string;
  parents: string[];
}

export type PlanOpenTarget =
  | { kind: 'meal-dish'; entryKey: string }
  | { kind: 'recipe'; recipeId: string; variantId?: string };

export interface MealPrepPlanWithSubRecipes {
  plan: PrepPlan;
  resolvedRecipeMap: Map<string, RecipeRecord>;
  sessionOwnerByTrackKey: Record<string, string>;
  openTargetByTrackKey: Record<string, PlanOpenTarget>;
  batchTrackKeys: string[];
  sharedBatches: SharedSubBatchInfo[];
  prerequisitesByTaskId: Record<string, string[]>;
}

export function buildMealPrepPlanWithSubRecipes(
  meal: MealRecord | undefined,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
  opts: { batchShared?: boolean } = {},
): MealPrepPlanWithSubRecipes {
  const empty: MealPrepPlanWithSubRecipes = {
    plan: { days: [], totalTasks: 0, conflictCount: 0 },
    resolvedRecipeMap: new Map(),
    sessionOwnerByTrackKey: {},
    openTargetByTrackKey: {},
    batchTrackKeys: [],
    sharedBatches: [],
    prerequisitesByTaskId: {},
  };
  if (!meal || meal.items.length === 0) return empty;

  const batchShared = opts.batchShared ?? true;
  const resolvedRecipeMap = new Map<string, RecipeRecord>();
  const scaleByTaskId: Record<string, number> = {};
  const sessionOwnerByTrackKey: Record<string, string> = {};
  const openTargetByTrackKey: Record<string, PlanOpenTarget> = {};
  const batchTrackKeys: string[] = [];
  const constraints: SubTrackConstraint[] = [];
  const plannerItems: Array<{
    recipe: RecipeRecord;
    scale: number;
    entryKey: string;
    displayName: string;
  }> = [];

  const sharedMap = new Map<
    string,
    {
      target: RecipeRecord;
      variantId?: string;
      displayName: string;
      totalScale: number;
      parents: Array<{ entryKey: string; name: string }>;
      downstreamTaskIds: string[];
      subSteps: RecipeGroup[];
    }
  >();

  let anySubRecipes = false;
  const resolvedViews = meal.items
    .map((entry) => {
      const rec = recipeMap.get(entry.recipeId);
      if (!rec) return null;
      const view = resolveRecipeWithSubRecipes(rec, recipeMap, {
        variantId: entry.variantId,
        parentScale: entry.scale,
        excludedOptionalGroupIds: entry.excludedOptionalGroupIds,
      });
      if (!view.variantFound) return null;
      if (view.hasSubRecipes) anySubRecipes = true;
      return {
        entry,
        entryKey: recipeEntryKey(entry.recipeId, entry.variantId),
        view,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  // Fast path: no sub-recipes in this meal — delegate directly to buildPrepPlan
  if (!anySubRecipes) {
    for (const { entry, entryKey, view } of resolvedViews) {
      resolvedRecipeMap.set(entryKey, view.activeRecipe);
      openTargetByTrackKey[entryKey] = { kind: 'meal-dish', entryKey };
      plannerItems.push({
        recipe: view.activeRecipe,
        scale: entry.scale,
        entryKey,
        displayName: view.displayName,
      });
    }
    return {
      plan: buildPrepPlan({
        items: plannerItems,
        serveDate: meal.serveDate,
        serveTime: meal.serveTime,
        plan: meal.plan,
      }),
      resolvedRecipeMap,
      sessionOwnerByTrackKey,
      openTargetByTrackKey,
      batchTrackKeys,
      sharedBatches: [],
      prerequisitesByTaskId: {},
    };
  }

  // Pass 1: Collect sub-recipe occurrences and downstream parent dependencies
  for (const { entry, entryKey, view } of resolvedViews) {
    const excluded = new Set(entry.excludedOptionalGroupIds ?? []);
    for (let i = 0; i < view.allBlocks.length; i += 1) {
      const b = view.allBlocks[i];
      if (b.kind !== 'sub-recipe' || !b.targetRecipe || b.missing || b.cycleBlocked) {
        continue;
      }
      if (b.group.optional && excluded.has(b.group.id)) continue;

      const downstream = view.allBlocks
        .slice(i + 1)
        .filter(
          (next) =>
            next.kind === 'inline' && !(next.group.optional && excluded.has(next.group.id)),
        )
        .map((next) => `${entryKey}:${next.group.id}`);

      const subKey = recipeEntryKey(b.targetRecipe.id, b.ref?.variantId);
      const cur = sharedMap.get(subKey);
      if (cur) {
        cur.totalScale += b.effectiveScale;
        cur.downstreamTaskIds.push(...downstream);
        if (!cur.parents.some((p) => p.entryKey === entryKey)) {
          cur.parents.push({ entryKey, name: view.displayName });
        }
      } else {
        sharedMap.set(subKey, {
          target: b.targetRecipe,
          variantId: b.ref?.variantId,
          displayName: b.targetDisplayName ?? b.targetRecipe.name,
          totalScale: b.effectiveScale,
          parents: [{ entryKey, name: view.displayName }],
          downstreamTaskIds: [...downstream],
          subSteps: b.subSteps.map((s) => s.group),
        });
      }
    }
  }

  const sharedBatches: SharedSubBatchInfo[] = [];
  const batchedKeys = new Set<string>();

  for (const [subKey, info] of sharedMap) {
    if (info.parents.length <= 1) continue;
    const parentNames = info.parents.map((p) => p.name);
    sharedBatches.push({
      key: subKey,
      name: info.displayName,
      totalScale: info.totalScale,
      scaleBadge: formatScaleBadge(info.totalScale),
      parents: parentNames,
    });
    if (!batchShared) continue;
    batchedKeys.add(subKey);

    const batchKey = `batch-${subKey.replaceAll('::', '--')}`;
    const batchLabel = `${info.displayName} · ${parentNames.join(' & ')}`;
    const batchRecipe: RecipeRecord = {
      ...info.target,
      id: batchKey,
      name: batchLabel,
      groups: info.subSteps.map((g, idx) => ({
        ...g,
        id: `${batchKey}-s${idx}`,
      })),
    };
    batchTrackKeys.push(batchKey);
    resolvedRecipeMap.set(batchKey, batchRecipe);
    openTargetByTrackKey[batchKey] = {
      kind: 'recipe',
      recipeId: info.target.id,
      variantId: info.variantId,
    };
    for (const g of batchRecipe.groups) {
      scaleByTaskId[`${batchKey}:${g.id}`] = info.totalScale;
    }
    plannerItems.push({
      recipe: batchRecipe,
      scale: info.totalScale,
      entryKey: batchKey,
      displayName: batchLabel,
    });
    if (info.downstreamTaskIds.length > 0) {
      constraints.push({
        trackKey: batchKey,
        downstreamTaskIds: info.downstreamTaskIds,
      });
    }
  }

  // Pass 2: Build parent tracks and individual non-batched sub-recipe tracks
  for (const { entry, entryKey, view } of resolvedViews) {
    const excluded = new Set(entry.excludedOptionalGroupIds ?? []);
    openTargetByTrackKey[entryKey] = { kind: 'meal-dish', entryKey };

    const mainGroups: RecipeGroup[] = [];
    for (let i = 0; i < view.allBlocks.length; i += 1) {
      const b = view.allBlocks[i];
      if (b.group.optional && excluded.has(b.group.id)) continue;
      if (b.kind === 'inline') {
        mainGroups.push(b.group);
        scaleByTaskId[`${entryKey}:${b.group.id}`] = entry.scale;
        continue;
      }
      if (!b.targetRecipe || b.missing || b.cycleBlocked) continue;
      const subKey = recipeEntryKey(b.targetRecipe.id, b.ref?.variantId);
      if (batchedKeys.has(subKey)) continue;

      const trackKey = `sub-${entryKey.replaceAll('::', '--')}-${b.group.id}`;
      const trackLabel = `${b.targetDisplayName ?? b.targetRecipe.name} · ${view.displayName}`;
      const trackRecipe: RecipeRecord = {
        ...b.targetRecipe,
        id: trackKey,
        name: trackLabel,
        groups: b.subSteps.map((s) => ({
          ...s.group,
          id: s.scopedId,
          title:
            b.subSteps.length === 1
              ? b.displayTitle
              : (s.group.title ?? b.displayTitle),
        })),
      };
      resolvedRecipeMap.set(trackKey, trackRecipe);
      sessionOwnerByTrackKey[trackKey] = entryKey;
      openTargetByTrackKey[trackKey] = { kind: 'meal-dish', entryKey };
      for (const g of trackRecipe.groups) {
        scaleByTaskId[`${trackKey}:${g.id}`] = b.effectiveScale;
      }
      plannerItems.push({
        recipe: trackRecipe,
        scale: b.effectiveScale,
        entryKey: trackKey,
        displayName: trackLabel,
      });

      const downstream = view.allBlocks
        .slice(i + 1)
        .filter(
          (next) =>
            next.kind === 'inline' && !(next.group.optional && excluded.has(next.group.id)),
        )
        .map((next) => `${entryKey}:${next.group.id}`);
      if (downstream.length > 0) {
        constraints.push({ trackKey, downstreamTaskIds: downstream });
      }
    }

    const parentRec: RecipeRecord = { ...view.activeRecipe, groups: mainGroups };
    resolvedRecipeMap.set(entryKey, parentRec);
    plannerItems.push({
      recipe: parentRec,
      scale: entry.scale,
      entryKey,
      displayName: view.displayName,
    });
  }

  const prerequisitesByTaskId: Record<string, string[]> = {};
  for (const c of constraints) {
    const trackRec = resolvedRecipeMap.get(c.trackKey);
    if (!trackRec || trackRec.groups.length === 0) continue;
    const trackTaskIds = trackRec.groups.map((g) => `${c.trackKey}:${g.id}`);
    for (const downId of c.downstreamTaskIds) {
      const list = prerequisitesByTaskId[downId] ?? [];
      for (const tid of trackTaskIds) {
        if (!list.includes(tid)) list.push(tid);
      }
      prerequisitesByTaskId[downId] = list;
    }
  }

  const plan = scheduleExpandedTracks({
    plannerItems,
    resolvedRecipeMap,
    constraints,
    scaleByTaskId,
    prerequisitesByTaskId,
    serveDate: meal.serveDate,
    serveTime: meal.serveTime,
    mealPlan: meal.plan,
  });

  return {
    plan,
    resolvedRecipeMap,
    sessionOwnerByTrackKey,
    openTargetByTrackKey,
    batchTrackKeys,
    sharedBatches,
    prerequisitesByTaskId,
  };
}
