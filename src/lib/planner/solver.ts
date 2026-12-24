/**
 * Stage 2: Day-of backward critical path, oven-conflict resolution,
 * single-cook active-work serialization + inactive interleaving, and synthetic reheat generation.
 */
import type { MealStepOverride, PrepStrategy } from '$lib/types';
import {
  intervalsOverlap,
  propagateEarlierInRecipe,
  resolveOvenConflicts,
  stepTotalMinutes,
} from './oven';
import type { PrepTask, ScheduledStep } from './types';

const MAX_DAY0_SHIFT_MIN = 720;

function createReheatTask(
  step: ScheduledStep,
  reasonDetail: string,
  startMin = 20,
): PrepTask {
  return {
    id: `reheat:${step.recipeId}:${step.groupId}`,
    kind: 'synthetic',
    recipeId: step.recipeId,
    recipeName: step.recipeName,
    groupId: step.groupId,
    groupIndex: step.groupIndex,
    scale: step.scale,
    title: `Warm / reheat ${step.recipeName}`,
    syntheticInstruction: `Warm ${step.recipeName} through before serving.`,
    dayOffset: 0,
    startMinutesBeforeServe: startMin,
    endMinutesBeforeServe: 0,
    activeMinutes: 5,
    inactiveMinutes: Math.max(0, startMin - 5),
    restMinutes: 0,
    estimated: true,
    resources: [],
    makeAheadSource: 'none',
    allowedDayRange: [0, 0],
    reasons: [{ kind: 'reheat', label: 'Reheat', detail: reasonDetail }],
    overridden: false,
  };
}

export function solveDayZeroSchedule(
  recipesSteps: ScheduledStep[][],
  strategy: PrepStrategy,
  overrides: Record<string, MealStepOverride>,
): {
  steps: ScheduledStep[];
  synthetics: PrepTask[];
  dismissedSyntheticIds: string[];
} {
  const recipeStepMap = new Map<string, ScheduledStep[]>();
  const reheatCandidates = new Map<string, { step: ScheduledStep; detail: string }>();

  // 1. Check recipes whose last hot-cooking step moved ahead (< 0) with no Day-0 heat step
  for (const steps of recipesSteps) {
    if (steps.length === 0) continue;
    recipeStepMap.set(steps[0].recipeId, steps);

    const hasDay0Heat = steps.some((s) => s.dayOffset === 0 && s.hasHeatVerb);
    const lastHot = [...steps].reverse().find((s) => s.isHotCookStep);
    if (lastHot && lastHot.dayOffset < 0 && !hasDay0Heat) {
      reheatCandidates.set(lastHot.id, {
        step: lastHot,
        detail: 'Prepared ahead; warm through before serving',
      });
    }

    // 2. Initial backward critical path for Day-0 steps
    const day0 = steps.filter((s) => s.dayOffset === 0);
    for (let i = day0.length - 1; i >= 0; i -= 1) {
      const step = day0[i];
      const dur = stepTotalMinutes(step);
      const ov = overrides[step.id];
      if (ov?.minutesBeforeServe !== undefined) {
        step.startMinutesBeforeServe = Math.max(0, Math.round(ov.minutesBeforeServe));
        step.endMinutesBeforeServe = step.startMinutesBeforeServe - dur;
      } else {
        const nextStart =
          i + 1 < day0.length ? (day0[i + 1].startMinutesBeforeServe ?? 0) : 0;
        const end = Math.max(0, nextStart);
        step.endMinutesBeforeServe = end;
        step.startMinutesBeforeServe = end + dur;
      }
    }
  }

  const day0Steps = recipesSteps.flat().filter((s) => s.dayOffset === 0);

  // 3. Initial oven conflict pass
  resolveOvenConflicts(day0Steps, recipeStepMap, strategy, true, reheatCandidates);

  // 4. Single-cook active-work serialization & inactive-window interleaving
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
        const rSteps = recipeStepMap.get(step.recipeId);
        if (rSteps) {
          const idx = rSteps.indexOf(step);
          if (idx > 0) propagateEarlierInRecipe(rSteps, idx);
        }
      }
    }

    const hostWait = day0Steps.find((other) => {
      if (other.recipeId === step.recipeId) return false;
      const waitDur = other.inactiveMinutes + other.restMinutes;
      if (waitDur < 10 || other.startMinutesBeforeServe === undefined) return false;
      const wStart = other.startMinutesBeforeServe - other.activeMinutes;
      const wEnd = wStart - waitDur;
      return intervalsOverlap(aStart, aEnd, wStart, wEnd);
    });
    if (hostWait && !step.reasons.some((r) => r.kind === 'interleaved')) {
      step.reasons.push({
        kind: 'interleaved',
        label: 'While waiting',
        detail: `Do while ${hostWait.recipeName} cooks or rests`,
      });
    }

    bookedActive.push({ start: aStart, end: aEnd, step });
  }

  // 5. Post-serialization oven verification pass so active shifts never hide a clash
  resolveOvenConflicts(
    day0Steps,
    recipeStepMap,
    strategy,
    strategy === 'auto',
    reheatCandidates,
  );

  // 6. Emit non-dismissed synthetic reheat tasks
  const synthetics: PrepTask[] = [];
  const dismissedSyntheticIds: string[] = [];
  for (const { step, detail } of reheatCandidates.values()) {
    const task = createReheatTask(step, detail);
    if (overrides[task.id]?.dismissed) {
      dismissedSyntheticIds.push(task.id);
    } else {
      synthetics.push(task);
    }
  }

  return {
    steps: recipesSteps.flat(),
    synthetics,
    dismissedSyntheticIds,
  };
}
