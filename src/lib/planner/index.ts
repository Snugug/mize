/**
 * Public entry point for the deterministic meal prep planner.
 */
import { resolveRecipeWithSubRecipes } from '$lib/recipe/sub-recipes';
import { recipeEntryKey, resolveRecipeVariant } from '$lib/recipe/variants';
import type {
  MealPlanConfig,
  MealRecord,
  MealStepOverride,
  RecipeRecord,
} from '$lib/types';
import { assignStepDays } from './days';
import { analyzeRecipeSteps } from './extract';
import { solveDayZeroSchedule } from './solver';
import type { PlannerInput, PrepPlan, PrepTask, ScheduledStep } from './types';
import { groupIntoDaysAndWindows } from './windows';

export type {
  ConflictNotice,
  InactiveKind,
  MakeAheadSource,
  PlannerInput,
  PlannerMealItem,
  PrepDay,
  PrepPlan,
  PrepTask,
  PrepWindow,
  ResourceTag,
  TaskReason,
  TaskReasonKind,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Defensively normalize a potentially malformed or imported MealPlanConfig.
 */
export function normalizeMealPlan(raw: unknown): MealPlanConfig {
  if (!isRecord(raw)) return {};
  const out: MealPlanConfig = {};

  if (raw.strategy === 'auto' || raw.strategy === 'conservative') {
    out.strategy = raw.strategy;
  }

  if (isRecord(raw.overrides)) {
    const cleanOverrides: Record<string, MealStepOverride> = {};
    for (const [key, val] of Object.entries(raw.overrides)) {
      if (!isRecord(val)) continue;
      const entry: MealStepOverride = {};
      if (typeof val.dayOffset === 'number' && Number.isFinite(val.dayOffset)) {
        entry.dayOffset = Math.max(-5, Math.min(0, Math.round(val.dayOffset)));
      }
      if (
        typeof val.minutesBeforeServe === 'number' &&
        Number.isFinite(val.minutesBeforeServe) &&
        val.minutesBeforeServe >= 0
      ) {
        entry.minutesBeforeServe = Math.round(val.minutesBeforeServe);
      }
      if (
        typeof val.order === 'number' &&
        Number.isFinite(val.order) &&
        val.order >= 0
      ) {
        entry.order = Math.round(val.order);
      }
      if (val.dismissed === true) {
        entry.dismissed = true;
      }
      if (Object.keys(entry).length > 0) {
        cleanOverrides[key] = entry;
      }
    }
    if (Object.keys(cleanOverrides).length > 0) {
      out.overrides = cleanOverrides;
    }
  }

  if (Array.isArray(raw.checkedSyntheticIds)) {
    const ids = raw.checkedSyntheticIds.filter(
      (id): id is string => typeof id === 'string' && id.length > 0,
    );
    if (ids.length > 0) {
      out.checkedSyntheticIds = [...new Set(ids)];
    }
  }

  return out;
}

function toPrepTask(
  step: ScheduledStep,
  overrides: Record<string, MealStepOverride>,
): PrepTask {
  const order = overrides[step.id]?.order;
  return {
    id: step.id,
    entryKey: step.entryKey,
    recipeId: step.recipeId,
    recipeName: step.recipeName,
    groupId: step.groupId,
    groupIndex: step.groupIndex,
    scale: step.scale,
    title: step.title,
    dayOffset: step.dayOffset,
    startMinutesBeforeServe: step.startMinutesBeforeServe,
    endMinutesBeforeServe:
      step.endMinutesBeforeServe !== undefined
        ? Math.max(0, step.endMinutesBeforeServe)
        : undefined,
    startRangeMinBefore: step.startRangeMinBefore,
    startRangeMaxBefore: step.startRangeMaxBefore,
    activeMinutes: step.activeMinutes,
    inactiveMinutes: step.inactiveMinutes,
    restMinutes: step.restMinutes,
    restMinMinutes: step.restMinMinutes,
    restMaxMinutes: step.restMaxMinutes,
    inactiveKind: step.inactiveKind,
    activeSpan: step.activeSpan,
    inactiveSpan: step.inactiveSpan,
    restSpan: step.restSpan,
    estimated: step.estimated,
    ovenTempF: step.ovenTempF,
    resources: step.resources,
    makeAheadSource: step.makeAheadSource,
    allowedDayRange: step.allowedDayRange,
    reasons: step.reasons,
    conflict: step.conflict,
    ...(order !== undefined ? { order } : {}),
    overridden: step.pinnedDay || step.pinnedTime,
  };
}

export function buildPrepPlan(input: PlannerInput): PrepPlan {
  const config = normalizeMealPlan(input.plan);
  const overrides = config.overrides ?? {};

  if (input.items.length === 0) {
    return {
      days: [],
      totalTasks: 0,
      conflictCount: 0,
    };
  }

  const analyzedByRecipe = input.items.map(
    ({ recipe, scale, entryKey, displayName }) =>
      analyzeRecipeSteps(
        recipe,
        scale,
        entryKey ?? recipe.id,
        displayName ?? recipe.name,
      ),
  );
  const dayAssigned = assignStepDays(analyzedByRecipe, overrides);
  const steps = solveDayZeroSchedule(dayAssigned, overrides);

  const allTasks: PrepTask[] = steps.map((step) => toPrepTask(step, overrides));
  const days = groupIntoDaysAndWindows(
    allTasks,
    input.serveDate,
    input.serveTime,
    input.prerequisitesByTaskId,
  );
  const conflictCount = allTasks.filter((t) => t.conflict !== undefined).length;

  return {
    days,
    totalTasks: allTasks.length,
    conflictCount,
  };
}

function baseGroupKey(key: string): string {
  return key.startsWith('reheat:') ? key.slice('reheat:'.length) : key;
}

/**
 * Remove stale override and synthetic check entries for recipes/variants/groups no longer in the meal.
 * Preserves overrides for temporarily excluded optional steps (checks `allGroups`) and valid `reheat:` keys.
 */
export function pruneMealPlan(
  meal: MealRecord,
  recipes: RecipeRecord[],
): MealRecord {
  if (!meal.plan) return meal;
  const plan = normalizeMealPlan(meal.plan);
  const recipeMap = new Map(recipes.map((r) => [r.id, r]));
  const validKeys = new Set<string>();

  for (const item of meal.items) {
    const base = recipeMap.get(item.recipeId);
    if (!base) continue;
    const resolved = resolveRecipeVariant(base, item.variantId);
    if (item.variantId && !resolved.variant) continue;
    const entryKey = recipeEntryKey(item.recipeId, item.variantId);
    for (const group of resolved.allGroups) {
      validKeys.add(`${entryKey}:${group.id}`);
    }
    const expanded = resolveRecipeWithSubRecipes(base, recipeMap, {
      variantId: item.variantId,
    });
    for (const block of expanded.allBlocks) {
      if (block.kind !== 'sub-recipe' || !block.targetRecipe) continue;
      const trackKey = `sub-${entryKey.replaceAll('::', '--')}-${block.group.id}`;
      const subKey = recipeEntryKey(block.targetRecipe.id, block.ref?.variantId);
      const batchKey = `batch-${subKey.replaceAll('::', '--')}`;
      block.subSteps.forEach((s, idx) => {
        validKeys.add(`${trackKey}:${s.scopedId}`);
        validKeys.add(`${batchKey}:${batchKey}-s${idx}`);
      });
    }
  }

  const nextPlan: MealPlanConfig = {};
  if (plan.strategy) nextPlan.strategy = plan.strategy;

  if (plan.overrides) {
    const kept: Record<string, MealStepOverride> = {};
    for (const [k, v] of Object.entries(plan.overrides)) {
      if (validKeys.has(baseGroupKey(k))) {
        kept[k] = v;
      }
    }
    if (Object.keys(kept).length > 0) nextPlan.overrides = kept;
  }

  if (plan.checkedSyntheticIds) {
    const kept = plan.checkedSyntheticIds.filter((id) =>
      validKeys.has(baseGroupKey(id)),
    );
    if (kept.length > 0) nextPlan.checkedSyntheticIds = kept;
  }

  const copy: MealRecord = { ...meal };
  if (Object.keys(nextPlan).length > 0) {
    copy.plan = nextPlan;
  } else {
    delete copy.plan;
  }
  return copy;
}
