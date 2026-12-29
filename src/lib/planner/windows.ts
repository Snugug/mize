/**
 * Stage 3: Dynamic bounded work-window bucketing, earlier-day grouping, and PrepDay assembly.
 */
import {
  formatBetweenWindow,
  formatClockWindow,
  formatDayHeader,
  isValidTime24,
} from './datetime';
import type { PrepDay, PrepTask, PrepWindow } from './types';

export const WINDOW_PIN_MINUTES = {
  hr5: 330,
  hr4: 270,
  hr3: 210,
  hr2: 150,
  prep: 90,
  final: 45,
  finish: 15,
} as const;

export interface DayZeroWindowChoice {
  key: string;
  chipLabel: string;
  pinMinutes: number;
  matches: (startMin: number) => boolean;
}

interface BoundedWindowSpec {
  id: string;
  relativeLabel: string;
  startBound: number;
  endBound: number;
}

function windowSpecForStart(startMin: number): BoundedWindowSpec {
  if (startMin <= 15) {
    return {
      id: 'day0:finish',
      relativeLabel: 'Finish & serve',
      startBound: 15,
      endBound: 0,
    };
  }
  if (startMin <= 60) {
    return {
      id: 'day0:final',
      relativeLabel: 'Final hour',
      startBound: 60,
      endBound: 15,
    };
  }
  if (startMin <= 120) {
    return {
      id: 'day0:prep',
      relativeLabel: '1–2 hr before',
      startBound: 120,
      endBound: 60,
    };
  }
  // Dynamic 1-hour bounded windows for anything > 2 hours before serve (2–3 hr, 3–4 hr, 4–5 hr, ...)
  const lowHour = Math.floor((startMin - 1) / 60);
  const highHour = lowHour + 1;
  return {
    id: `day0:hr${lowHour}`,
    relativeLabel: `${lowHour}–${highHour} hr before`,
    startBound: highHour * 60,
    endBound: lowHour * 60,
  };
}

/**
 * Bounded Day-of window chips for the timing override popover.
 * Always includes 5–6 hr down to Finish & serve, plus an earlier hour chip if the task starts earlier.
 */
export function dayZeroWindowChoices(
  currentStartMin = 0,
): DayZeroWindowChoice[] {
  const maxLowHour = Math.min(
    12,
    Math.max(5, currentStartMin > 120 ? Math.floor((currentStartMin - 1) / 60) : 5),
  );
  const choices: DayZeroWindowChoice[] = [];
  for (let h = maxLowHour; h >= 2; h -= 1) {
    const low = h * 60;
    const high = (h + 1) * 60;
    choices.push({
      key: `hr${h}`,
      chipLabel: `${h}–${h + 1} hr`,
      pinMinutes: low + 30,
      matches: (m) => m > low && m <= high,
    });
  }
  choices.push(
    {
      key: 'prep',
      chipLabel: '1–2 hr',
      pinMinutes: WINDOW_PIN_MINUTES.prep,
      matches: (m) => m > 60 && m <= 120,
    },
    {
      key: 'final',
      chipLabel: 'Final hr',
      pinMinutes: WINDOW_PIN_MINUTES.final,
      matches: (m) => m > 15 && m <= 60,
    },
    {
      key: 'finish',
      chipLabel: 'Serve',
      pinMinutes: WINDOW_PIN_MINUTES.finish,
      matches: (m) => m <= 15,
    },
  );
  return choices;
}

function compareManualOrder(a: PrepTask, b: PrepTask): number {
  const oa = a.order;
  const ob = b.order;
  if (oa !== undefined && ob !== undefined && oa !== ob) return oa - ob;
  if (oa !== undefined && ob === undefined) return -1;
  if (oa === undefined && ob !== undefined) return 1;
  return 0;
}

/**
 * Topologically sort tasks within a single window so manual `order` and default
 * comparators take effect ONLY where they do not invert intra-recipe step order
 * (`groupIndex`) or cross-track sub-recipe prerequisites.
 */
function sortWindowTasksPreservingDependencies(
  tasks: PrepTask[],
  defaultCompare: (a: PrepTask, b: PrepTask) => number,
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>,
): PrepTask[] {
  if (tasks.length <= 1) return [...tasks];

  const byId = new Map<string, PrepTask>();
  const dependents = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const t of tasks) {
    byId.set(t.id, t);
    dependents.set(t.id, new Set());
    inDegree.set(t.id, 0);
  }

  const addEdge = (prereqId: string, depId: string): void => {
    if (prereqId === depId) return;
    if (!byId.has(prereqId) || !byId.has(depId)) return;
    const set = dependents.get(prereqId)!;
    if (!set.has(depId)) {
      set.add(depId);
      inDegree.set(depId, (inDegree.get(depId) ?? 0) + 1);
    }
  };

  // Intra-recipe chain: groupIndex ascending within the same entryKey
  const byEntry = new Map<string, PrepTask[]>();
  for (const t of tasks) {
    const list = byEntry.get(t.entryKey) ?? [];
    list.push(t);
    byEntry.set(t.entryKey, list);
  }
  for (const list of byEntry.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.groupIndex - b.groupIndex);
    for (let i = 1; i < list.length; i += 1) {
      addEdge(list[i - 1].id, list[i].id);
    }
  }

  // Cross-track prerequisites (e.g., sub-recipe track steps before parent steps)
  if (prerequisitesByTaskId) {
    for (const t of tasks) {
      const prereqs = prerequisitesByTaskId[t.id];
      if (!prereqs) continue;
      for (const prereqId of prereqs) {
        addEdge(prereqId, t.id);
      }
    }
  }

  const compareReady = (a: PrepTask, b: PrepTask): number => {
    const orderCmp = compareManualOrder(a, b);
    if (orderCmp !== 0) return orderCmp;
    return defaultCompare(a, b);
  };

  const ready: PrepTask[] = [];
  for (const t of tasks) {
    if ((inDegree.get(t.id) ?? 0) === 0) ready.push(t);
  }

  const result: PrepTask[] = [];
  while (ready.length > 0) {
    ready.sort(compareReady);
    const next = ready.shift()!;
    result.push(next);
    for (const depId of dependents.get(next.id) ?? []) {
      const remaining = (inDegree.get(depId) ?? 1) - 1;
      inDegree.set(depId, remaining);
      if (remaining === 0) {
        ready.push(byId.get(depId)!);
      }
    }
  }

  // Defensive cycle guard: append any unvisited tasks deterministically
  if (result.length < tasks.length) {
    const emitted = new Set(result.map((t) => t.id));
    const rest = tasks.filter((t) => !emitted.has(t.id)).sort(defaultCompare);
    result.push(...rest);
  }

  return result;
}

function sortDayZeroTasks(
  tasks: PrepTask[],
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>,
): PrepTask[] {
  return sortWindowTasksPreservingDependencies(
    tasks,
    (a, b) => {
      const sa = a.startMinutesBeforeServe ?? 0;
      const sb = b.startMinutesBeforeServe ?? 0;
      if (sa !== sb) return sb - sa;
      const nameCmp = a.recipeName.localeCompare(b.recipeName);
      if (nameCmp !== 0) return nameCmp;
      return a.groupIndex - b.groupIndex;
    },
    prerequisitesByTaskId,
  );
}

function sortEarlierDayTasks(
  tasks: PrepTask[],
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>,
): PrepTask[] {
  const maxWaitByRecipe = new Map<string, number>();
  for (const t of tasks) {
    const wait = t.inactiveMinutes + t.restMinutes;
    const prev = maxWaitByRecipe.get(t.entryKey) ?? 0;
    if (wait > prev) maxWaitByRecipe.set(t.entryKey, wait);
  }
  return sortWindowTasksPreservingDependencies(
    tasks,
    (a, b) => {
      const wa = maxWaitByRecipe.get(a.entryKey) ?? 0;
      const wb = maxWaitByRecipe.get(b.entryKey) ?? 0;
      if (wa !== wb) return wb - wa;
      const nameCmp = a.recipeName.localeCompare(b.recipeName);
      if (nameCmp !== 0) return nameCmp;
      const idCmp = a.entryKey.localeCompare(b.entryKey);
      if (idCmp !== 0) return idCmp;
      return a.groupIndex - b.groupIndex;
    },
    prerequisitesByTaskId,
  );
}

function buildDayZeroWindows(
  tasks: PrepTask[],
  serveTime?: string,
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>,
): PrepWindow[] {
  const hasClock = isValidTime24(serveTime);
  const grouped = new Map<
    string,
    { spec: BoundedWindowSpec; tasks: PrepTask[] }
  >();

  for (const task of tasks) {
    const spec = windowSpecForStart(task.startMinutesBeforeServe ?? 0);
    const entry = grouped.get(spec.id);
    if (entry) {
      entry.tasks.push(task);
    } else {
      grouped.set(spec.id, { spec, tasks: [task] });
    }
  }

  return [...grouped.values()]
    .sort((a, b) => b.spec.startBound - a.spec.startBound)
    .map(({ spec, tasks: bucket }, winIndex) => {
      const sorted = sortDayZeroTasks(bucket, prerequisitesByTaskId);
      // When the earliest Day-of window contains a single ranged step, label the window itself
      // directly with that step's exact feasible start range ("Between X and Y") — said once.
      if (winIndex === 0 && sorted.length === 1) {
        const only = sorted[0];
        if (
          only.startRangeMinBefore !== undefined &&
          only.startRangeMaxBefore !== undefined &&
          only.startRangeMaxBefore > 15 &&
          only.startRangeMaxBefore - only.startRangeMinBefore >= 10
        ) {
          return {
            id: spec.id,
            label: formatBetweenWindow(
              only.startRangeMinBefore,
              only.startRangeMaxBefore,
              serveTime,
            ),
            startMinutesBeforeServe: only.startRangeMaxBefore,
            endMinutesBeforeServe: only.startRangeMinBefore,
            tasks: sorted,
          };
        }
      }

      const clockLabel = hasClock
        ? formatClockWindow(serveTime!, spec.startBound, spec.endBound)
        : undefined;
      return {
        id: spec.id,
        label: clockLabel ?? spec.relativeLabel,
        startMinutesBeforeServe: spec.startBound,
        endMinutesBeforeServe: spec.endBound,
        tasks: sorted,
      };
    });
}

function buildEarlierDayWindows(
  dayOffset: number,
  tasks: PrepTask[],
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>,
): PrepWindow[] {
  const lastLongWaitIdxByRecipe = new Map<string, number>();
  for (const t of tasks) {
    if (t.inactiveMinutes + t.restMinutes >= 240) {
      const prev = lastLongWaitIdxByRecipe.get(t.entryKey) ?? -1;
      if (t.groupIndex > prev) lastLongWaitIdxByRecipe.set(t.entryKey, t.groupIndex);
    }
  }

  const longWaits = sortEarlierDayTasks(
    tasks.filter((t) => {
      const maxIdx = lastLongWaitIdxByRecipe.get(t.entryKey);
      return maxIdx !== undefined && t.groupIndex <= maxIdx;
    }),
    prerequisitesByTaskId,
  );
  const prepAhead = sortEarlierDayTasks(
    tasks.filter((t) => {
      const maxIdx = lastLongWaitIdxByRecipe.get(t.entryKey);
      return maxIdx === undefined || t.groupIndex > maxIdx;
    }),
    prerequisitesByTaskId,
  );

  if (longWaits.length > 0 && prepAhead.length > 0) {
    return [
      {
        id: `day${dayOffset}:wait`,
        label: 'Start overnight / long wait',
        tasks: longWaits,
      },
      {
        id: `day${dayOffset}:ahead`,
        label: 'Prep & make-ahead',
        tasks: prepAhead,
      },
    ];
  }

  return [
    {
      id: `day${dayOffset}:all`,
      label: '',
      tasks: sortEarlierDayTasks(tasks, prerequisitesByTaskId),
    },
  ];
}

export function groupIntoDaysAndWindows(
  tasks: PrepTask[],
  serveDate?: string,
  serveTime?: string,
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>,
): PrepDay[] {
  const byDay = new Map<number, PrepTask[]>();
  for (const task of tasks) {
    const list = byDay.get(task.dayOffset) ?? [];
    list.push(task);
    byDay.set(task.dayOffset, list);
  }

  const sortedOffsets = [...byDay.keys()].sort((a, b) => a - b);
  return sortedOffsets.map((dayOffset) => {
    const dayTasks = byDay.get(dayOffset)!;
    const head = formatDayHeader(dayOffset, serveDate);
    const windows =
      dayOffset === 0
        ? buildDayZeroWindows(dayTasks, serveTime, prerequisitesByTaskId)
        : buildEarlierDayWindows(dayOffset, dayTasks, prerequisitesByTaskId);

    const totalActiveMinutes = dayTasks.reduce(
      (sum, t) => sum + t.activeMinutes,
      0,
    );

    return {
      dayOffset,
      label: head.label,
      relativeLabel: head.relativeLabel,
      isoDate: head.isoDate,
      totalActiveMinutes,
      taskCount: dayTasks.length,
      windows,
    };
  });
}
