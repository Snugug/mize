/**
 * Public entry point for the deterministic meal prep planner.
 */
import type {
  MealPlanConfig,
  MealRecord,
  MealStepOverride,
  PrepStrategy,
  RecipeRecord,
} from '$lib/types';
import { assignStepDays } from './days';
import { analyzeRecipeSteps } from './extract';
import { solveDayZeroSchedule } from './solver';
import type { PlannerInput, PrepPlan, PrepTask, ScheduledStep } from './types';
import { groupIntoDaysAndWindows } from './windows';

export type {
  ConflictNotice,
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

function toPrepTask(step: ScheduledStep): PrepTask {
  return {
    id: step.id,
    kind: 'step',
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
    activeMinutes: step.activeMinutes,
    inactiveMinutes: step.inactiveMinutes,
    restMinutes: step.restMinutes,
    estimated: step.estimated,
    ovenTempF: step.ovenTempF,
    resources: step.resources,
    makeAheadSource: step.makeAheadSource,
    allowedDayRange: step.allowedDayRange,
    reasons: step.reasons,
    conflict: step.conflict,
    overridden: step.pinnedDay || step.pinnedTime,
  };
}

export function buildPrepPlan(input: PlannerInput): PrepPlan {
  const config = normalizeMealPlan(input.plan);
  const strategy: PrepStrategy = config.strategy ?? 'auto';
  const overrides = config.overrides ?? {};

  if (input.items.length === 0) {
    return {
      strategy,
      days: [],
      totalTasks: 0,
      overrideCount: 0,
      dismissedSyntheticIds: [],
      conflictCount: 0,
    };
  }

  const analyzedByRecipe = input.items.map(({ recipe, scale }) =>
    analyzeRecipeSteps(recipe, scale, strategy),
  );
  const dayAssigned = assignStepDays(analyzedByRecipe, strategy, overrides);
  const { steps, synthetics, dismissedSyntheticIds } = solveDayZeroSchedule(
    dayAssigned,
    strategy,
    overrides,
  );

  const allTasks: PrepTask[] = [...steps.map(toPrepTask), ...synthetics];
  const days = groupIntoDaysAndWindows(allTasks, input.serveDate, input.serveTime);

  const validTaskIds = new Set(allTasks.map((t) => t.id));
  const dismissedSet = new Set(dismissedSyntheticIds);
  let overrideCount = 0;
  for (const [key, ov] of Object.entries(overrides)) {
    if (validTaskIds.has(key) && (ov.dayOffset !== undefined || ov.minutesBeforeServe !== undefined)) {
      overrideCount += 1;
    } else if (dismissedSet.has(key) && ov.dismissed) {
      overrideCount += 1;
    }
  }

  const conflictCount = allTasks.filter((t) => t.conflict !== undefined).length;

  return {
    strategy,
    days,
    totalTasks: allTasks.length,
    overrideCount,
    dismissedSyntheticIds,
    conflictCount,
  };
}

function baseGroupKey(key: string): string {
  return key.startsWith('reheat:') ? key.slice('reheat:'.length) : key;
}

/**
 * Remove stale override and synthetic check entries for recipes/groups no longer in the meal.
 * Preserves valid `reheat:${recipeId}:${groupId}` keys.
 */
export function pruneMealPlan(
  meal: MealRecord,
  recipes: RecipeRecord[],
): MealRecord {
  if (!meal.plan) return meal;
  const plan = normalizeMealPlan(meal.plan);
  const includedIds = new Set(meal.items.map((i) => i.recipeId));
  const validKeys = new Set<string>();

  for (const recipe of recipes) {
    if (!includedIds.has(recipe.id)) continue;
    for (const group of recipe.groups) {
      validKeys.add(`${recipe.id}:${group.id}`);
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
