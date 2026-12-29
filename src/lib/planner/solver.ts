/**
 * Stage 2: Day-of backward critical path, safe oven-conflict resolution,
 * and single-cook active-work serialization + inactive interleaving.
 */
import type { MealStepOverride } from '$lib/types';
import {
  intervalsOverlap,
  propagateEarlierInRecipe,
  resolveOvenConflicts,
  stepTotalMinutes,
} from './oven';
import type { ScheduledStep } from './types';

const MAX_DAY0_SHIFT_MIN = 720;

function spanMin(span?: { minMinutes: number }, fallback = 0): number {
  return span ? Math.max(0, Math.round(span.minMinutes)) : fallback;
}

function spanMax(
  span?: { minMinutes: number; maxMinutes?: number },
  fallback = 0,
): number {
  return span
    ? Math.max(0, Math.round(span.maxMinutes ?? span.minMinutes))
    : fallback;
}

function stepMinTotal(step: ScheduledStep): number {
  return (
    spanMin(step.activeSpan, step.activeMinutes) +
    spanMin(step.inactiveSpan, step.inactiveMinutes) +
    step.restMinMinutes
  );
}

function stepMaxTotal(step: ScheduledStep): number {
  const actMax = spanMax(step.activeSpan, step.activeMinutes);
  const inactMin = spanMin(step.inactiveSpan, step.inactiveMinutes);
  const inactMax = spanMax(step.inactiveSpan, step.inactiveMinutes);
  // Required rest is restMin; flexible rest up to restMax absorbs early finish rather than stacking on max cook.
  const maxWithMinRest = actMax + inactMax + step.restMinMinutes;
  if (step.restMaxMinutes > step.restMinMinutes) {
    const capForFastCook = actMax + inactMin + step.restMaxMinutes;
    return Math.min(maxWithMinRest, capForFastCook);
  }
  return maxWithMinRest;
}

export function solveDayZeroSchedule(
  recipesSteps: ScheduledStep[][],
  overrides: Record<string, MealStepOverride>,
): ScheduledStep[] {
  const recipeStepMap = new Map<string, ScheduledStep[]>();
  const initialStartById = new Map<string, number>();

  // 1. Initial backward critical path for Day-0 steps (p80 + min/max start range)
  for (const steps of recipesSteps) {
    if (steps.length === 0) continue;
    recipeStepMap.set(steps[0].entryKey, steps);

    const day0 = steps.filter((s) => s.dayOffset === 0);
    for (let i = day0.length - 1; i >= 0; i -= 1) {
      const step = day0[i];
      const dur = stepTotalMinutes(step);
      const ov = overrides[step.id];
      const next = i + 1 < day0.length ? day0[i + 1] : undefined;
      const nextStart = Math.max(0, next?.startMinutesBeforeServe ?? 0);
      if (ov?.minutesBeforeServe !== undefined) {
        const pinnedStart = Math.max(0, Math.round(ov.minutesBeforeServe));
        // An earlier step on Day 0 must finish at or before its next step in the same recipe starts.
        const effectiveStart = Math.max(pinnedStart, nextStart + dur);
        step.startMinutesBeforeServe = effectiveStart;
        step.endMinutesBeforeServe = effectiveStart - dur;
        step.startRangeMinBefore = effectiveStart;
        step.startRangeMaxBefore = effectiveStart;
      } else {
        const end = nextStart;
        step.endMinutesBeforeServe = end;
        step.startMinutesBeforeServe = end + dur;

        const nextMin = Math.max(0, next?.startRangeMinBefore ?? 0);
        const nextMax = Math.max(0, next?.startRangeMaxBefore ?? 0);
        step.startRangeMinBefore = nextMin + stepMinTotal(step);
        step.startRangeMaxBefore = nextMax + stepMaxTotal(step);
      }
      initialStartById.set(step.id, step.startMinutesBeforeServe);
    }
  }

  const day0Steps = recipesSteps.flat().filter((s) => s.dayOffset === 0);

  // 2. Initial oven conflict pass
  resolveOvenConflicts(day0Steps, recipeStepMap);

  // 3. Single-cook active-work serialization & inactive-window interleaving
  const activeSteps = day0Steps
    .filter((s) => s.activeMinutes > 0)
    .sort((a, b) => {
      if (a.pinnedTime !== b.pinnedTime) return a.pinnedTime ? -1 : 1;
      const aEnd = (a.startMinutesBeforeServe ?? 0) - a.activeMinutes;
      const bEnd = (b.startMinutesBeforeServe ?? 0) - b.activeMinutes;
      if (aEnd !== bEnd) return aEnd - bEnd;
      return a.id.localeCompare(b.id);
    });

  const bookedActive: Array<{ start: number; end: number; step: ScheduledStep }> = [];

  for (const step of activeSteps) {
    let aStart = step.startMinutesBeforeServe ?? step.activeMinutes;
    let aEnd = aStart - step.activeMinutes;

    if (!step.pinnedTime) {
      let guard = 0;
      while (guard < 24) {
        guard += 1;
        const clash = bookedActive.find((b) =>
          intervalsOverlap(aStart, aEnd, b.start, b.end),
        );
        if (!clash) break;
        const shift = clash.start - aEnd;
        if (aStart + shift > MAX_DAY0_SHIFT_MIN) {
          step.conflict ??= {
            kind: 'active-overload',
            label: 'Busy window',
            detail: 'Overlapping hands-on prep exceeds 12 hr day budget',
          };
          break;
        }
        aStart += shift;
        aEnd = aStart - step.activeMinutes;
        step.startMinutesBeforeServe = aStart;
        step.endMinutesBeforeServe = aStart - stepTotalMinutes(step);
        const rSteps = recipeStepMap.get(step.entryKey);
        if (rSteps) {
          const idx = rSteps.indexOf(step);
          if (idx > 0) propagateEarlierInRecipe(rSteps, idx);
        }
      }
    }

    bookedActive.push({ start: aStart, end: aEnd, step });
  }

  // 4. Post-serialization oven verification pass so active shifts never hide a clash
  resolveOvenConflicts(day0Steps, recipeStepMap);

  // Preserve any oven/active shift deltas on the step's min/max start range
  for (const step of day0Steps) {
    if (step.pinnedTime) {
      if (step.startMinutesBeforeServe !== undefined) {
        step.startRangeMinBefore = step.startMinutesBeforeServe;
        step.startRangeMaxBefore = step.startMinutesBeforeServe;
      }
      continue;
    }
    const init = initialStartById.get(step.id);
    if (
      init !== undefined &&
      step.startMinutesBeforeServe !== undefined &&
      step.startRangeMinBefore !== undefined &&
      step.startRangeMaxBefore !== undefined
    ) {
      const shiftDelta = Math.max(0, step.startMinutesBeforeServe - init);
      if (shiftDelta > 0) {
        step.startRangeMinBefore += shiftDelta;
        step.startRangeMaxBefore += shiftDelta;
      }
    }
  }

  return recipesSteps.flat();
}
