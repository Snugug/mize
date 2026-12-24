/**
 * Pure local calendar date and 24-hour clock arithmetic for meal prep planning.
 * Uses local Date(year, month - 1, day) construction to avoid UTC timezone drift.
 */

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_24_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const DAY_FORMATTER = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});

const SHORT_CHIP_FORMATTER = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  day: 'numeric',
});

const CLOCK_FORMATTER = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
});

function parseIsoParts(value: string): [number, number, number] | undefined {
  const match = value.match(ISO_DATE_RE);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }
  return [year, month, day];
}

export function isValidIsoDate(value?: string): value is string {
  return typeof value === 'string' && parseIsoParts(value) !== undefined;
}

export function isValidTime24(value?: string): value is string {
  return typeof value === 'string' && TIME_24_RE.test(value);
}

export function parseTime24Minutes(serveTime: string): number {
  const match = serveTime.match(TIME_24_RE);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function shiftIsoDate(isoDate: string, dayOffset: number): string {
  const parts = parseIsoParts(isoDate);
  if (!parts) return isoDate;
  const date = new Date(parts[0], parts[1] - 1, parts[2] + dayOffset);
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatRelativeDay(dayOffset: number): string {
  if (dayOffset === 0) return 'Day of';
  if (dayOffset === -1) return 'Day before';
  const count = Math.abs(dayOffset);
  return dayOffset < 0 ? `${count} days before` : `${count} days after`;
}

export function formatDayHeader(
  dayOffset: number,
  serveDate?: string,
): { label: string; relativeLabel: string; isoDate?: string } {
  const relativeLabel = formatRelativeDay(dayOffset);
  if (!isValidIsoDate(serveDate)) {
    return { label: relativeLabel, relativeLabel };
  }
  const isoDate = shiftIsoDate(serveDate, dayOffset);
  const parts = parseIsoParts(isoDate)!;
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  return {
    label: DAY_FORMATTER.format(date),
    relativeLabel,
    isoDate,
  };
}

export function formatShortDayChip(
  dayOffset: number,
  serveDate?: string,
): string {
  if (isValidIsoDate(serveDate)) {
    const isoDate = shiftIsoDate(serveDate, dayOffset);
    const parts = parseIsoParts(isoDate)!;
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    return SHORT_CHIP_FORMATTER.format(date);
  }
  if (dayOffset === 0) return 'Day of';
  return `Day ${dayOffset}`;
}

function formatMinutesOfDay(minutesOfDay: number): string {
  const wrapped = ((minutesOfDay % 1440) + 1440) % 1440;
  const hrs = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  return CLOCK_FORMATTER.format(new Date(2026, 0, 1, hrs, mins));
}

export function formatClockTime(
  serveTime: string,
  minutesBeforeServe: number,
): string {
  const serveMins = parseTime24Minutes(serveTime);
  const target = serveMins - Math.round(minutesBeforeServe);
  const clock = formatMinutesOfDay(target);
  if (target < 0) {
    return `Prev day ${clock}`;
  }
  return clock;
}

export function formatClockWindow(
  serveTime: string,
  startMinBefore?: number,
  endMinBefore?: number,
): string | undefined {
  if (!isValidTime24(serveTime)) return undefined;
  if (
    (startMinBefore !== undefined && startMinBefore >= 1440) ||
    (endMinBefore !== undefined && endMinBefore >= 1440)
  ) {
    return undefined;
  }
  if (startMinBefore === undefined && endMinBefore !== undefined) {
    return `Before ${formatClockTime(serveTime, endMinBefore)}`;
  }
  if (startMinBefore !== undefined && endMinBefore !== undefined) {
    return `${formatClockTime(serveTime, startMinBefore)}–${formatClockTime(serveTime, endMinBefore)}`;
  }
  return undefined;
}

function formatRelativeDuration(mins: number): string {
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs === 0) return `${rem} min`;
  if (rem === 0) return `${hrs} hr`;
  return `${hrs} hr ${rem} min`;
}

export function formatTaskStartCue(
  startMinBefore?: number,
  serveTime?: string,
  rangeMinBefore?: number,
  rangeMaxBefore?: number,
): string | undefined {
  if (startMinBefore === undefined) return undefined;

  if (rangeMinBefore !== undefined && rangeMaxBefore !== undefined) {
    const rMin = Math.max(0, Math.round(rangeMinBefore / 5) * 5);
    const rMax = Math.max(rMin, Math.round(rangeMaxBefore / 5) * 5);
    if (rMax > 15 && rMax - rMin >= 10) {
      if (isValidTime24(serveTime) && rMax < 1440) {
        const earliest = formatClockTime(serveTime, rMax);
        const latest = formatClockTime(serveTime, rMin);
        return `Between ${earliest} and ${latest}`;
      }
      return `Between ${formatRelativeDuration(rMin)} and ${formatRelativeDuration(rMax)} before`;
    }
  }

  if (startMinBefore <= 15) return undefined;
  const rounded = Math.max(15, Math.round(startMinBefore / 5) * 5);
  if (isValidTime24(serveTime) && rounded < 1440) {
    return `~${formatClockTime(serveTime, rounded)}`;
  }
  return `~${formatRelativeDuration(rounded)} before`;
}

export function formatMealDateTimeSummary(
  serveDate?: string,
  serveTime?: string,
): string | undefined {
  const parts: string[] = [];
  if (isValidIsoDate(serveDate)) {
    const [y, m, d] = parseIsoParts(serveDate)!;
    parts.push(DAY_FORMATTER.format(new Date(y, m - 1, d)));
  }
  if (isValidTime24(serveTime)) {
    parts.push(formatMinutesOfDay(parseTime24Minutes(serveTime)));
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}
