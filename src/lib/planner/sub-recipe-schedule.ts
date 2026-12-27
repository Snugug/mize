/**
 * Schedules expanded sub-recipe tracks alongside parent recipes via `buildPrepPlan`,
 * anchoring Day-0 sub-recipe tails strictly before their earliest downstream parent step.
 */
import { buildPrepPlan } from '$lib/planner';
import type { PlannerMealItem, PrepPlan } from '$lib/planner/types';
import type { MealPlanConfig, MealStepOverride, RecipeRecord } from '$lib/types';

export interface SubTrackConstraint {
  trackKey: string;
  downstreamTaskIds: string[];
}

export function scheduleExpandedTracks(opts: {
  plannerItems: PlannerMealItem[];
  resolvedRecipeMap: ReadonlyMap<string, RecipeRecord>;
  constraints: readonly SubTrackConstraint[];
  scaleByTaskId: Readonly<Record<string, number>>;
  serveDate?: string;
  serveTime?: string;
  mealPlan?: MealPlanConfig;
}): PrepPlan {
  const draft = buildPrepPlan({
    items: opts.plannerItems,
    serveDate: opts.serveDate,
    serveTime: opts.serveTime,
  });

  const taskById = new Map<string, { dayOffset: number; start?: number }>();
  for (const day of draft.days) {
    for (const win of day.windows) {
      for (const t of win.tasks) {
        taskById.set(t.id, {
          dayOffset: day.dayOffset,
          start: t.startMinutesBeforeServe,
        });
      }
    }
  }

  const autoOverrides: Record<string, MealStepOverride> = {};
  for (const c of opts.constraints) {
    const trackRec = opts.resolvedRecipeMap.get(c.trackKey);
    const lastGroup = trackRec?.groups.at(-1);
    if (!trackRec || !lastGroup) continue;
    const lastId = `${c.trackKey}:${lastGroup.id}`;
    const lastScheduled = taskById.get(lastId);
    if (!lastScheduled || lastScheduled.dayOffset !== 0) continue;

    let earliestDownstreamStart = 0;
    for (const downId of c.downstreamTaskIds) {
      const d = taskById.get(downId);
      if (d && d.dayOffset === 0 && d.start !== undefined) {
        earliestDownstreamStart = Math.max(earliestDownstreamStart, d.start);
      }
    }
    if (earliestDownstreamStart > 0) {
      const dur =
        (lastGroup.times.active?.minMinutes ?? 10) +
        (lastGroup.times.inactive?.minMinutes ?? 0) +
        (lastGroup.times.rest?.minMinutes ?? 0);
      if ((lastScheduled.start ?? 0) < earliestDownstreamStart + dur) {
        autoOverrides[lastId] = {
          dayOffset: 0,
          minutesBeforeServe: earliestDownstreamStart + dur,
        };
      }
    }
  }

  const mergedOverrides: Record<string, MealStepOverride> = { ...autoOverrides };
  for (const [id, userOv] of Object.entries(opts.mealPlan?.overrides ?? {})) {
    const auto = mergedOverrides[id];
    mergedOverrides[id] =
      auto &&
      userOv.dayOffset === undefined &&
      userOv.minutesBeforeServe === undefined
        ? { ...auto, ...userOv }
        : userOv;
  }

  const plan =
    Object.keys(mergedOverrides).length > 0 || opts.mealPlan?.strategy
      ? buildPrepPlan({
          items: opts.plannerItems,
          serveDate: opts.serveDate,
          serveTime: opts.serveTime,
          plan: {
            ...opts.mealPlan,
            overrides: mergedOverrides,
          },
        })
      : draft;

  for (const day of plan.days) {
    for (const win of day.windows) {
      for (const task of win.tasks) {
        const exactScale = opts.scaleByTaskId[task.id];
        if (exactScale !== undefined) task.scale = exactScale;
      }
    }
  }

  return plan;
}
