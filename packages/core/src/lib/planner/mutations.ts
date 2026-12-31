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

    // Resolve conflicting day/time pins and stale list order within the same recipe entry
    // so intra-recipe step relationships always stay chronological.
    const { isReheat, entryKey, groupId } = parsePlanTaskId(taskId);
    if (recipe && !isReheat && groupId) {
      const targetIdx = recipe.groups.findIndex((g) => g.id === groupId);
      if (targetIdx >= 0) {
        const targetIsDay0 =
          override.dayOffset === undefined || override.dayOffset === 0;
        for (let i = 0; i < recipe.groups.length; i += 1) {
          if (i === targetIdx) continue;
          const siblingKey = `${entryKey}:${recipe.groups[i].id}`;
          const sib = overrides[siblingKey];
          if (!sib) continue;

          const nextSib: MealStepOverride = { ...sib };
          let changed = false;

          if (nextSib.order !== undefined) {
            delete nextSib.order;
            changed = true;
          }

          if (override.dayOffset !== undefined && nextSib.dayOffset !== undefined) {
            if (i < targetIdx && nextSib.dayOffset > override.dayOffset) {
              nextSib.dayOffset = override.dayOffset;
              if (override.dayOffset < 0) delete nextSib.minutesBeforeServe;
              changed = true;
            } else if (i > targetIdx && nextSib.dayOffset < override.dayOffset) {
              nextSib.dayOffset = override.dayOffset;
              if (override.dayOffset < 0) delete nextSib.minutesBeforeServe;
              changed = true;
            }
          }

          if (
            targetIsDay0 &&
            override.minutesBeforeServe !== undefined &&
            (nextSib.dayOffset === undefined || nextSib.dayOffset === 0) &&
            nextSib.minutesBeforeServe !== undefined
          ) {
            if (i < targetIdx && nextSib.minutesBeforeServe <= override.minutesBeforeServe) {
              delete nextSib.minutesBeforeServe;
              changed = true;
            } else if (
              i > targetIdx &&
              nextSib.minutesBeforeServe >= override.minutesBeforeServe
            ) {
              delete nextSib.minutesBeforeServe;
              changed = true;
            }
          }

          if (changed) {
            if (Object.keys(nextSib).length > 0) {
              overrides[siblingKey] = nextSib;
            } else {
              delete overrides[siblingKey];
            }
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
 * Returns whether swapping an earlier adjacent task (`firstTaskId`) with a later
 * adjacent task (`secondTaskId`) preserves intra-recipe and sub-recipe ordering.
 */
export function canSwapWindowTasks(
  firstTaskId: string,
  secondTaskId: string,
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>,
): boolean {
  if (firstTaskId === secondTaskId) return false;
  const first = parsePlanTaskId(firstTaskId);
  const second = parsePlanTaskId(secondTaskId);
  if (first.entryKey === second.entryKey) return false;
  if (prerequisitesByTaskId?.[secondTaskId]?.includes(firstTaskId)) return false;
  return true;
}

/**
 * Move a prep task up or down one slot within its current window list,
 * persisting explicit 0-based `order` values for all tasks in that window.
 * Rejects swaps that would invert step order within a recipe or across sub-recipe dependencies.
 */
export function reorderMealWindowTasks(
  meal: MealRecord,
  windowTaskIds: readonly string[],
  taskId: string,
  direction: 'up' | 'down',
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>,
): MealRecord {
  const idx = windowTaskIds.indexOf(taskId);
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || targetIdx < 0 || targetIdx >= windowTaskIds.length) {
    return meal;
  }

  const firstId = direction === 'up' ? windowTaskIds[targetIdx] : windowTaskIds[idx];
  const secondId = direction === 'up' ? windowTaskIds[idx] : windowTaskIds[targetIdx];
  if (!canSwapWindowTasks(firstId, secondId, prerequisitesByTaskId)) {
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
