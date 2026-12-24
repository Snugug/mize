/**
 * Stage 1: Multi-day distribution with hard user day overrides, single/last-group
 * required overnight waits, and deterministic intra-recipe dependency clamping.
 */
import type { MealStepOverride, PrepStrategy } from '$lib/types';
import type { AnalyzedStep, ScheduledStep } from './types';

const MIN_DAY_OFFSET = -5;
const MAX_DAY_ACTIVE_BUDGET = 90;
const SINGLE_RECIPE_DAY0_THRESHOLD = 60;

function clampDay(day: number): number {
  return Math.max(MIN_DAY_OFFSET, Math.min(0, Math.round(day)));
}

function enforceMonotonicity(steps: ScheduledStep[]): void {
  // Backward pass: ensure prerequisites occur on or before dependents
  for (let i = steps.length - 2; i >= 0; i -= 1) {
    if (steps[i].dayOffset > steps[i + 1].dayOffset) {
      steps[i].dayOffset = steps[i + 1].dayOffset;
    }
  }
  // Forward pass: ensure dependents occur on or after prerequisites
  for (let i = 1; i < steps.length; i += 1) {
    if (steps[i].dayOffset < steps[i - 1].dayOffset) {
      steps[i].dayOffset = steps[i - 1].dayOffset;
    }
  }
}

export function assignStepDays(
  recipesSteps: AnalyzedStep[][],
  strategy: PrepStrategy,
  overrides: Record<string, MealStepOverride>,
): ScheduledStep[][] {
  const recipeCount = recipesSteps.length;
  const totalDay0Active = recipesSteps.reduce(
    (sum, steps) =>
      sum +
      steps.reduce(
        (s, step) =>
          step.requiredDaysBefore === 0 ? s + step.activeMinutes : s,
        0,
      ),
    0,
  );

  // Initialize scheduled wrappers with hard user pins
  const scheduled: ScheduledStep[][] = recipesSteps.map((steps) =>
    steps.map((step) => {
      const ov = overrides[step.id];
      const pinnedDay = ov?.dayOffset !== undefined;
      const pinnedTime = ov?.minutesBeforeServe !== undefined;
      const maxAhead = Math.max(
        step.maxMakeAheadDays,
        pinnedDay ? Math.abs(ov!.dayOffset!) : 0,
      );
      return {
        ...step,
        dayOffset: pinnedDay ? clampDay(ov!.dayOffset!) : 0,
        pinnedDay,
        pinnedTime,
        allowedDayRange: [clampDay(-Math.max(maxAhead, 3)), 0],
        reasons: [],
      };
    }),
  );

  // Apply required multi-day waits (including single-group / last-group overnight waits)
  for (const steps of scheduled) {
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      const step = steps[i];
      const nextDay = i + 1 < steps.length ? steps[i + 1].dayOffset : 0;
      if (step.requiredDaysBefore > 0 && !step.pinnedDay) {
        const target = clampDay(nextDay - step.requiredDaysBefore);
        if (target < step.dayOffset) {
          step.dayOffset = target;
        }
        step.reasons.push({
          kind: 'required-wait',
          label: step.implicitOvernight ? 'Overnight' : 'Long wait',
          detail: 'Required wait time before serving',
        });
      }
      // Pull unpinned prerequisites along if step is earlier than them
      for (let j = i - 1; j >= 0; j -= 1) {
        if (!steps[j].pinnedDay && steps[j].dayOffset > step.dayOffset) {
          steps[j].dayOffset = step.dayOffset;
        }
      }
    }
    enforceMonotonicity(steps);
  }

  // Track active minutes accumulated per earlier day for balanced distribution
  const earlierDayActive = new Map<number, number>();
  for (const steps of scheduled) {
    for (const step of steps) {
      if (step.dayOffset < 0) {
        earlierDayActive.set(
          step.dayOffset,
          (earlierDayActive.get(step.dayOffset) ?? 0) + step.activeMinutes,
        );
      }
    }
  }

  // Distribute optional explicit + inferred make-ahead steps
  const allowInferredSpread =
    strategy === 'auto' &&
    (recipeCount >= 2 || totalDay0Active > SINGLE_RECIPE_DAY0_THRESHOLD);

  for (const steps of scheduled) {
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (step.pinnedDay || step.pinnedTime) continue;
      if (step.dayOffset < 0) continue;

      const isExplicit = step.makeAheadSource === 'explicit';
      const isInferred = step.makeAheadSource === 'inferred';
      if (!isExplicit && !isInferred) continue;

      if (strategy === 'conservative') {
        if (isExplicit) {
          step.reasons.push({
            kind: 'make-ahead',
            label: 'Make-ahead',
            detail: `Can be done up to ${step.maxMakeAheadDays}d ahead`,
          });
        }
        continue;
      }

      if (isInferred && !allowInferredSpread) continue;

      // Respect any downstream pinned step that stays on Day 0? Moving an earlier step to Day -1
      // is valid (step[i].day <= step[i+1].day). Only avoid moving if an UPSTREAM step is pinned to Day 0.
      const upstreamPinnedDay0 = steps
        .slice(0, i)
        .some((prev) => prev.pinnedDay && prev.dayOffset === 0);
      if (upstreamPinnedDay0) continue;

      let targetDay = -1;
      if (
        step.maxMakeAheadDays >= 2 &&
        (earlierDayActive.get(-1) ?? 0) >= MAX_DAY_ACTIVE_BUDGET
      ) {
        targetDay = -2;
      }

      step.dayOffset = targetDay;
      earlierDayActive.set(
        targetDay,
        (earlierDayActive.get(targetDay) ?? 0) + step.activeMinutes,
      );
      step.reasons.push({
        kind: isExplicit ? 'make-ahead' : 'inferred-make-ahead',
        label: 'Make-ahead',
        detail: isExplicit
          ? `Recipe allows up to ${step.maxMakeAheadDays}d ahead`
          : 'Auto-scheduled ahead to lighten Day-of workload',
      });

      // Pull unpinned prerequisites in the same recipe along
      for (let j = i - 1; j >= 0; j -= 1) {
        if (!steps[j].pinnedDay && steps[j].dayOffset > targetDay) {
          steps[j].dayOffset = targetDay;
          earlierDayActive.set(
            targetDay,
            (earlierDayActive.get(targetDay) ?? 0) + steps[j].activeMinutes,
          );
        }
      }
    }
    enforceMonotonicity(steps);
  }

  // Tag pinned steps and estimated durations concisely
  for (const steps of scheduled) {
    for (const step of steps) {
      if (step.pinnedDay || step.pinnedTime) {
        step.reasons.unshift({
          kind: 'pinned',
          label: 'Pinned',
          detail: 'Manually adjusted for this meal',
        });
      }
      if (step.estimated) {
        step.reasons.push({
          kind: 'estimated-time',
          label: `~${step.activeMinutes}m`,
          detail: 'Estimated prep duration',
        });
      }
    }
  }

  return scheduled;
}
