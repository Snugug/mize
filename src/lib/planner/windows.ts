/**
 * Stage 3: Work-window bucketing, earlier-day grouping, and PrepDay assembly.
 */
import {
  formatClockWindow,
  formatDayHeader,
  isValidTime24,
} from './datetime';
import type { PrepDay, PrepTask, PrepWindow } from './types';

export const WINDOW_PIN_MINUTES = {
  earlier: 300,
  mid: 180,
  prep: 90,
  final: 45,
  finish: 15,
} as const;

export type DayZeroWindowKey = keyof typeof WINDOW_PIN_MINUTES;

interface WindowSpec {
  key: DayZeroWindowKey;
  relativeLabel: string;
  chipLabel: string;
  startBound?: number;
  endBound: number;
  matches: (startMin: number) => boolean;
}

export const DAY_ZERO_WINDOWS: readonly WindowSpec[] = [
  {
    key: 'earlier',
    relativeLabel: '4+ hr before',
    chipLabel: '4+ hr',
    startBound: undefined,
    endBound: 240,
    matches: (m) => m > 240,
  },
  {
    key: 'mid',
    relativeLabel: '2–4 hr before',
    chipLabel: '2–4 hr',
    startBound: 240,
    endBound: 120,
    matches: (m) => m > 120 && m <= 240,
  },
  {
    key: 'prep',
    relativeLabel: '1–2 hr before',
    chipLabel: '1–2 hr',
    startBound: 120,
    endBound: 60,
    matches: (m) => m > 60 && m <= 120,
  },
  {
    key: 'final',
    relativeLabel: 'Final hour',
    chipLabel: 'Final hr',
    startBound: 60,
    endBound: 15,
    matches: (m) => m > 15 && m <= 60,
  },
  {
    key: 'finish',
    relativeLabel: 'Finish & serve',
    chipLabel: 'Serve',
    startBound: 15,
    endBound: 0,
    matches: (m) => m <= 15,
  },
];

function sortDayZeroTasks(tasks: PrepTask[]): PrepTask[] {
  return [...tasks].sort((a, b) => {
    const sa = a.startMinutesBeforeServe ?? 0;
    const sb = b.startMinutesBeforeServe ?? 0;
    if (sa !== sb) return sb - sa;
    const nameCmp = a.recipeName.localeCompare(b.recipeName);
    if (nameCmp !== 0) return nameCmp;
    return a.groupIndex - b.groupIndex;
  });
}

function sortEarlierDayTasks(tasks: PrepTask[]): PrepTask[] {
  const maxWaitByRecipe = new Map<string, number>();
  for (const t of tasks) {
    const wait = t.inactiveMinutes + t.restMinutes;
    const prev = maxWaitByRecipe.get(t.recipeId) ?? 0;
    if (wait > prev) maxWaitByRecipe.set(t.recipeId, wait);
  }
  return [...tasks].sort((a, b) => {
    const wa = maxWaitByRecipe.get(a.recipeId) ?? 0;
    const wb = maxWaitByRecipe.get(b.recipeId) ?? 0;
    if (wa !== wb) return wb - wa;
    const nameCmp = a.recipeName.localeCompare(b.recipeName);
    if (nameCmp !== 0) return nameCmp;
    const idCmp = a.recipeId.localeCompare(b.recipeId);
    if (idCmp !== 0) return idCmp;
    return a.groupIndex - b.groupIndex;
  });
}

function buildDayZeroWindows(tasks: PrepTask[], serveTime?: string): PrepWindow[] {
  const hasClock = isValidTime24(serveTime);
  const windows: PrepWindow[] = [];

  for (const spec of DAY_ZERO_WINDOWS) {
    const bucket = sortDayZeroTasks(
      tasks.filter((t) => spec.matches(t.startMinutesBeforeServe ?? 0)),
    );
    if (bucket.length === 0) continue;

    const clockLabel = hasClock
      ? formatClockWindow(serveTime!, spec.startBound, spec.endBound)
      : undefined;

    windows.push({
      id: `day0:${spec.key}`,
      label: clockLabel ?? spec.relativeLabel,
      sublabel: clockLabel ? spec.relativeLabel : undefined,
      startMinutesBeforeServe: spec.startBound,
      endMinutesBeforeServe: spec.endBound,
      tasks: bucket,
    });
  }

  return windows;
}

function buildEarlierDayWindows(dayOffset: number, tasks: PrepTask[]): PrepWindow[] {
  const lastLongWaitIdxByRecipe = new Map<string, number>();
  for (const t of tasks) {
    if (t.inactiveMinutes + t.restMinutes >= 240) {
      const prev = lastLongWaitIdxByRecipe.get(t.recipeId) ?? -1;
      if (t.groupIndex > prev) lastLongWaitIdxByRecipe.set(t.recipeId, t.groupIndex);
    }
  }

  // Keep prerequisites (groupIndex <= lastLongWaitIdx) with their overnight wait step
  const longWaits = sortEarlierDayTasks(
    tasks.filter((t) => {
      const maxIdx = lastLongWaitIdxByRecipe.get(t.recipeId);
      return maxIdx !== undefined && t.groupIndex <= maxIdx;
    }),
  );
  const prepAhead = sortEarlierDayTasks(
    tasks.filter((t) => {
      const maxIdx = lastLongWaitIdxByRecipe.get(t.recipeId);
      return maxIdx === undefined || t.groupIndex > maxIdx;
    }),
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
      tasks: sortEarlierDayTasks(tasks),
    },
  ];
}

export function groupIntoDaysAndWindows(
  tasks: PrepTask[],
  serveDate?: string,
  serveTime?: string,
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
        ? buildDayZeroWindows(dayTasks, serveTime)
        : buildEarlierDayWindows(dayOffset, dayTasks);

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
