/**
 * Day-of oven & broiler interval conflict detection, bounded greedy shifting,
 * and compatible-temperature sharing annotations.
 */
import type { ScheduledStep } from './types';

const OVEN_COMPAT_DELTA_F = 25;
const OVEN_SWITCH_BUFFER_MIN = 10;
const MAX_DAY0_SHIFT_MIN = 720;

export interface OvenInterval {
  step: ScheduledStep;
  ovenStart: number;
  ovenEnd: number;
  isBroiler: boolean;
  tempF?: number;
}

export function stepTotalMinutes(step: ScheduledStep): number {
  return step.activeMinutes + step.inactiveMinutes + step.restMinutes;
}

export function intervalsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart > bEnd && bStart > aEnd;
}

export function propagateEarlierInRecipe(
  recipeSteps: ScheduledStep[],
  idx: number,
): void {
  for (let i = idx - 1; i >= 0; i -= 1) {
    const cur = recipeSteps[i];
    const next = recipeSteps[i + 1];
    if (cur.dayOffset !== 0 || next.dayOffset !== 0) continue;
    if (cur.pinnedTime) continue;
    const neededEnd = next.startMinutesBeforeServe ?? 0;
    const dur = stepTotalMinutes(cur);
    if ((cur.endMinutesBeforeServe ?? 0) < neededEnd) {
      cur.endMinutesBeforeServe = neededEnd;
      cur.startMinutesBeforeServe = neededEnd + dur;
    }
  }
}

function usesOven(step: ScheduledStep): boolean {
  if (step.resources.includes('broiler')) return true;
  if (step.inactiveMinutes > 0) {
    return step.inactiveKind === 'oven';
  }
  return step.resources.includes('oven');
}

function ovenIntervalFor(step: ScheduledStep): OvenInterval | undefined {
  if (!usesOven(step) || step.startMinutesBeforeServe === undefined) return undefined;
  const start = step.startMinutesBeforeServe;
  const inactive = step.inactiveMinutes;
  const ovenStart = inactive > 0 ? start - step.activeMinutes : start;
  const duration = inactive > 0 ? inactive : Math.max(step.activeMinutes, 10);
  const ovenEnd = ovenStart - duration;
  return {
    step,
    ovenStart,
    ovenEnd,
    isBroiler: step.resources.includes('broiler'),
    tempF: step.ovenTempF,
  };
}

function ovenIncompatible(a: OvenInterval, b: OvenInterval): boolean {
  if (!intervalsOverlap(a.ovenStart, a.ovenEnd, b.ovenStart, b.ovenEnd)) {
    return false;
  }
  if (a.isBroiler || b.isBroiler) return true;
  if (a.tempF !== undefined && b.tempF !== undefined) {
    return Math.abs(a.tempF - b.tempF) > OVEN_COMPAT_DELTA_F;
  }
  return false;
}

function ovenShareable(a: OvenInterval, b: OvenInterval): boolean {
  if (!intervalsOverlap(a.ovenStart, a.ovenEnd, b.ovenStart, b.ovenEnd)) {
    return false;
  }
  if (a.isBroiler || b.isBroiler) return false;
  if (a.tempF !== undefined && b.tempF !== undefined) {
    return Math.abs(a.tempF - b.tempF) <= OVEN_COMPAT_DELTA_F;
  }
  return false;
}

export function resolveOvenConflicts(
  day0Steps: ScheduledStep[],
  recipeStepMap: Map<string, ScheduledStep[]>,
): void {
  const ovenSteps = day0Steps.filter(usesOven);
  if (ovenSteps.length < 2) return;

  // Place pinned, serve-immediately, and lowest-holdability dishes first
  const ordered = [...ovenSteps].sort((a, b) => {
    if (a.pinnedTime !== b.pinnedTime) return a.pinnedTime ? -1 : 1;
    if (a.serveImmediately !== b.serveImmediately) {
      return a.serveImmediately ? -1 : 1;
    }
    if (a.holdMinutes !== b.holdMinutes) return a.holdMinutes - b.holdMinutes;
    return a.id.localeCompare(b.id);
  });

  const placed: OvenInterval[] = [];

  for (const step of ordered) {
    let interval = ovenIntervalFor(step);
    if (!interval) continue;

    if (step.conflict?.kind === 'oven-temp') {
      step.conflict = undefined;
    }
    step.reasons = step.reasons.filter((r) => r.kind !== 'oven-shared');

    let passes = 0;
    while (passes < 6) {
      passes += 1;
      const blockers = placed.filter((other) => ovenIncompatible(interval!, other));
      if (blockers.length === 0) break;

      const highestBlockerStart = Math.max(...blockers.map((b) => b.ovenStart));
      const neededOvenEnd = highestBlockerStart + OVEN_SWITCH_BUFFER_MIN;
      const delta = neededOvenEnd - interval.ovenEnd;
      const blockerNames = blockers.map((b) =>
        b.tempF ? `${b.tempF}°F ${b.step.recipeName}` : b.step.recipeName,
      );

      // A dish's rest window [restMin, restMax] leaves the oven free and can expand up to restMax
      // so other oven dishes overlap safely during the rest period.
      const totalRestAfterShift =
        step.restMinMinutes + (step.endMinutesBeforeServe ?? 0) + delta;
      const canShiftSafely =
        step.isRoomTempOrCold ||
        (step.restMaxMinutes > 0 && totalRestAfterShift <= step.restMaxMinutes);

      if (
        !step.pinnedTime &&
        canShiftSafely &&
        (step.startMinutesBeforeServe ?? 0) + delta <= MAX_DAY0_SHIFT_MIN
      ) {
        step.startMinutesBeforeServe = (step.startMinutesBeforeServe ?? 0) + delta;
        step.endMinutesBeforeServe =
          step.startMinutesBeforeServe - stepTotalMinutes(step);
        const rSteps = recipeStepMap.get(step.recipeId);
        if (rSteps) {
          const idx = rSteps.indexOf(step);
          if (idx > 0) propagateEarlierInRecipe(rSteps, idx);
        }
        if (!step.reasons.some((r) => r.kind === 'oven-shifted')) {
          step.reasons.push({
            kind: 'oven-shifted',
            label: 'Oven shift',
            detail: `Shifted earlier to avoid ${blockerNames.join(', ')}`,
          });
        }
        interval = ovenIntervalFor(step)!;
        continue;
      }

      const suggestedStart = Math.min(
        MAX_DAY0_SHIFT_MIN,
        Math.round((step.startMinutesBeforeServe ?? 0) + Math.max(delta, 15)),
      );
      step.conflict = {
        kind: 'oven-temp',
        label: 'Oven clash',
        detail: `${step.ovenTempF ? `${step.ovenTempF}°F` : 'Oven'} overlaps ${blockerNames.join(', ')}`,
        suggestedMinutesBeforeServe: suggestedStart,
      };
      break;
    }

    const shared = placed.filter((other) => ovenShareable(interval!, other));
    if (shared.length > 0 && !step.reasons.some((r) => r.kind === 'oven-shared')) {
      step.reasons.push({
        kind: 'oven-shared',
        label: 'Shared oven',
        detail: `Within ${OVEN_COMPAT_DELTA_F}°F of ${shared.map((s) => s.step.recipeName).join(', ')}`,
      });
    }

    placed.push(interval);
  }
}
