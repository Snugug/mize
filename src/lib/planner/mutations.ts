/**
 * Pure immutable MealRecord mutators for serve date/time, strategy, and step overrides.
 */
import type {
  MealPlanConfig,
  MealRecord,
  MealStepOverride,
  PrepStrategy,
  RecipeRecord,
} from '$lib/types';
import { isValidIsoDate, isValidTime24 } from './datetime';
import { normalizeMealPlan } from './index';

function withPlan(meal: MealRecord, nextPlan: MealPlanConfig): MealRecord {
  const copy: MealRecord = { ...meal };
  if (Object.keys(nextPlan).length > 0) {
    copy.plan = nextPlan;
  } else {
    delete copy.plan;
  }
  return copy;
}

export function setMealDateTime(
  meal: MealRecord,
  patch: { serveDate?: string; serveTime?: string },
): MealRecord {
  const copy: MealRecord = { ...meal };
  if ('serveDate' in patch) {
    if (isValidIsoDate(patch.serveDate)) copy.serveDate = patch.serveDate;
    else delete copy.serveDate;
  }
  if ('serveTime' in patch) {
    if (isValidTime24(patch.serveTime)) copy.serveTime = patch.serveTime;
    else delete copy.serveTime;
  }
  return copy;
}

export function setMealStrategy(
  meal: MealRecord,
  strategy: PrepStrategy,
): MealRecord {
  const plan = normalizeMealPlan(meal.plan);
  return withPlan(meal, { ...plan, strategy });
}

export function setMealOverride(
  meal: MealRecord,
  recipe: RecipeRecord | undefined,
  taskId: string,
  override: MealStepOverride | null,
): MealRecord {
  const plan = normalizeMealPlan(meal.plan);
  const overrides: Record<string, MealStepOverride> = {
    ...(plan.overrides ?? {}),
  };

  if (override === null) {
    delete overrides[taskId];
  } else {
    overrides[taskId] = { ...override };

    // Resolve conflicting day pins within the same recipe so monotonicity never deadlocks
    if (recipe && override.dayOffset !== undefined) {
      const targetGroupId = taskId.slice(recipe.id.length + 1);
      const targetIdx = recipe.groups.findIndex((g) => g.id === targetGroupId);
      if (targetIdx >= 0) {
        for (let i = 0; i < recipe.groups.length; i += 1) {
          if (i === targetIdx) continue;
          const siblingKey = `${recipe.id}:${recipe.groups[i].id}`;
          const sib = overrides[siblingKey];
          if (!sib || sib.dayOffset === undefined) continue;
          if (i < targetIdx && sib.dayOffset > override.dayOffset) {
            const nextSib: MealStepOverride = { ...sib, dayOffset: override.dayOffset };
            if (override.dayOffset < 0) delete nextSib.minutesBeforeServe;
            overrides[siblingKey] = nextSib;
          } else if (i > targetIdx && sib.dayOffset < override.dayOffset) {
            const nextSib: MealStepOverride = { ...sib, dayOffset: override.dayOffset };
            if (override.dayOffset < 0) delete nextSib.minutesBeforeServe;
            overrides[siblingKey] = nextSib;
          }
        }
      }
    }
  }

  const nextPlan: MealPlanConfig = { ...plan };
  if (Object.keys(overrides).length > 0) {
    nextPlan.overrides = overrides;
  } else {
    delete nextPlan.overrides;
  }
  return withPlan(meal, nextPlan);
}

export function dismissMealSynthetic(
  meal: MealRecord,
  taskId: string,
): MealRecord {
  const plan = normalizeMealPlan(meal.plan);
  const overrides: Record<string, MealStepOverride> = {
    ...(plan.overrides ?? {}),
    [taskId]: { dismissed: true },
  };
  const checked = (plan.checkedSyntheticIds ?? []).filter((id) => id !== taskId);
  const nextPlan: MealPlanConfig = { ...plan, overrides };
  if (checked.length > 0) nextPlan.checkedSyntheticIds = checked;
  else delete nextPlan.checkedSyntheticIds;
  return withPlan(meal, nextPlan);
}

export function toggleMealSynthetic(
  meal: MealRecord,
  taskId: string,
): MealRecord {
  const plan = normalizeMealPlan(meal.plan);
  const current = plan.checkedSyntheticIds ?? [];
  const nextChecked = current.includes(taskId)
    ? current.filter((id) => id !== taskId)
    : [...current, taskId];
  const nextPlan: MealPlanConfig = { ...plan };
  if (nextChecked.length > 0) nextPlan.checkedSyntheticIds = nextChecked;
  else delete nextPlan.checkedSyntheticIds;
  return withPlan(meal, nextPlan);
}

export function resetMealPlan(meal: MealRecord): MealRecord {
  const plan = normalizeMealPlan(meal.plan);
  const nextPlan: MealPlanConfig = {};
  if (plan.strategy) nextPlan.strategy = plan.strategy;
  if (plan.checkedSyntheticIds && plan.checkedSyntheticIds.length > 0) {
    nextPlan.checkedSyntheticIds = plan.checkedSyntheticIds;
  }
  return withPlan(meal, nextPlan);
}
