/**
 * Pure immutable MealRecord mutators for serve date/time, strategy, and step overrides.
 */
import { parsePlanTaskId } from '$lib/recipe/variants';
import type {
  MealPlanConfig,
  MealRecord,
  MealStepOverride,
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

    // Resolve conflicting day pins within the same recipe entry so monotonicity never deadlocks
    const { isReheat, entryKey, groupId } = parsePlanTaskId(taskId);
    if (recipe && !isReheat && override.dayOffset !== undefined && groupId) {
      const targetIdx = recipe.groups.findIndex((g) => g.id === groupId);
      if (targetIdx >= 0) {
        for (let i = 0; i < recipe.groups.length; i += 1) {
          if (i === targetIdx) continue;
          const siblingKey = `${entryKey}:${recipe.groups[i].id}`;
          const sib = overrides[siblingKey];
          if (!sib || sib.dayOffset === undefined) continue;
          if (i < targetIdx && sib.dayOffset > override.dayOffset) {
            const nextSib: MealStepOverride = {
              ...sib,
              dayOffset: override.dayOffset,
            };
            delete nextSib.order;
            if (override.dayOffset < 0) delete nextSib.minutesBeforeServe;
            overrides[siblingKey] = nextSib;
          } else if (i > targetIdx && sib.dayOffset < override.dayOffset) {
            const nextSib: MealStepOverride = {
              ...sib,
              dayOffset: override.dayOffset,
            };
            delete nextSib.order;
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

/**
 * Move a prep task up or down one slot within its current window list,
 * persisting explicit 0-based `order` values for all tasks in that window.
 */
export function reorderMealWindowTasks(
  meal: MealRecord,
  windowTaskIds: readonly string[],
  taskId: string,
  direction: 'up' | 'down',
): MealRecord {
  const idx = windowTaskIds.indexOf(taskId);
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || targetIdx < 0 || targetIdx >= windowTaskIds.length) {
    return meal;
  }

  const reordered = [...windowTaskIds];
  [reordered[idx], reordered[targetIdx]] = [reordered[targetIdx], reordered[idx]];

  const plan = normalizeMealPlan(meal.plan);
  const overrides: Record<string, MealStepOverride> = {
    ...(plan.overrides ?? {}),
  };

  for (let i = 0; i < reordered.length; i += 1) {
    const id = reordered[i];
    overrides[id] = { ...(overrides[id] ?? {}), order: i };
  }

  return withPlan(meal, { ...plan, overrides });
}
