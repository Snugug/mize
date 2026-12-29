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
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>;
  serveDate?: string;
  serveTime?: string;
  mealPlan?: MealPlanConfig;
}): PrepPlan {
  // Include user overrides in the draft pass so sub-recipe tracks see moved parent steps
  const draft = buildPrepPlan({
    items: opts.plannerItems,
    serveDate: opts.serveDate,
    serveTime: opts.serveTime,
    plan: opts.mealPlan,
    prerequisitesByTaskId: opts.prerequisitesByTaskId,
  });

  const taskById = new Map<
    string,
    { dayOffset: number; start?: number; totalMinutes: number }
  >();
  for (const day of draft.days) {
    for (const win of day.windows) {
      for (const t of win.tasks) {
        taskById.set(t.id, {
          dayOffset: day.dayOffset,
          start: t.startMinutesBeforeServe,
          totalMinutes: t.activeMinutes + t.inactiveMinutes + t.restMinutes,
        });
      }
    }
  }

  const autoOverrides: Record<string, MealStepOverride> = {};
  const shiftedTrackKeys = new Set<string>();
  for (const c of opts.constraints) {
    const trackRec = opts.resolvedRecipeMap.get(c.trackKey);
    const lastGroup = trackRec?.groups.at(-1);
    if (!trackRec || !lastGroup) continue;
    const lastId = `${c.trackKey}:${lastGroup.id}`;
    const lastScheduled = taskById.get(lastId);
    if (!lastScheduled) continue;

    let earliestDownstreamDay: number | undefined;
    let earliestDownstreamDay0Start = 0;
    for (const downId of c.downstreamTaskIds) {
      const d = taskById.get(downId);
      if (!d) continue;
      earliestDownstreamDay =
        earliestDownstreamDay === undefined
          ? d.dayOffset
          : Math.min(earliestDownstreamDay, d.dayOffset);
      if (d.dayOffset === 0 && d.start !== undefined) {
        earliestDownstreamDay0Start = Math.max(
          earliestDownstreamDay0Start,
          d.start,
        );
      }
    }
    if (earliestDownstreamDay === undefined) continue;

    if (lastScheduled.dayOffset > earliestDownstreamDay) {
      autoOverrides[lastId] = { dayOffset: earliestDownstreamDay };
      shiftedTrackKeys.add(c.trackKey);
    } else if (
      lastScheduled.dayOffset === 0 &&
      earliestDownstreamDay === 0 &&
      earliestDownstreamDay0Start > 0
    ) {
      const neededStart =
        earliestDownstreamDay0Start + lastScheduled.totalMinutes;
      if ((lastScheduled.start ?? 0) < neededStart) {
        autoOverrides[lastId] = {
          dayOffset: 0,
          minutesBeforeServe: neededStart,
        };
        shiftedTrackKeys.add(c.trackKey);
      }
    }
  }

  let plan = draft;
  if (Object.keys(autoOverrides).length > 0) {
    const mergedOverrides: Record<string, MealStepOverride> = {};
    for (const [id, userOv] of Object.entries(opts.mealPlan?.overrides ?? {})) {
      const copy: MealStepOverride = { ...userOv };
      const trackKey = id.slice(0, id.lastIndexOf(':'));
      if (shiftedTrackKeys.has(trackKey)) {
        delete copy.order;
      }
      if (Object.keys(copy).length > 0) {
        mergedOverrides[id] = copy;
      }
    }

    for (const [id, auto] of Object.entries(autoOverrides)) {
      const next: MealStepOverride = {
        ...(mergedOverrides[id] ?? {}),
        ...auto,
      };
      delete next.order;
      if (auto.dayOffset !== undefined && auto.dayOffset < 0) {
        delete next.minutesBeforeServe;
      }
      mergedOverrides[id] = next;
    }

    plan = buildPrepPlan({
      items: opts.plannerItems,
      serveDate: opts.serveDate,
      serveTime: opts.serveTime,
      plan: {
        ...opts.mealPlan,
        overrides: mergedOverrides,
      },
      prerequisitesByTaskId: opts.prerequisitesByTaskId,
    });
  }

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
