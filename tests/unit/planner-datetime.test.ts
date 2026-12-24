import { describe, expect, it } from 'vitest';
import {
  formatClockTime,
  formatClockWindow,
  formatDayHeader,
  formatMealDateTimeSummary,
  formatShortDayChip,
  formatTaskStartCue,
  isValidIsoDate,
  isValidTime24,
  shiftIsoDate,
} from '$lib/planner/datetime';

describe('planner datetime utilities', () => {
  it('validates ISO dates strictly', () => {
    expect(isValidIsoDate('2026-11-26')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true);
    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('not-a-date')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
    expect(isValidIsoDate(undefined)).toBe(false);
  });

  it('validates 24h HH:MM times strictly', () => {
    expect(isValidTime24('00:00')).toBe(true);
    expect(isValidTime24('18:30')).toBe(true);
    expect(isValidTime24('23:59')).toBe(true);
    expect(isValidTime24('24:00')).toBe(false);
    expect(isValidTime24('6:00')).toBe(false);
    expect(isValidTime24('12:60')).toBe(false);
    expect(isValidTime24('')).toBe(false);
  });

  it('shifts local ISO dates across month and year boundaries without UTC drift', () => {
    expect(shiftIsoDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftIsoDate('2024-03-01', -1)).toBe('2024-02-29');
    expect(shiftIsoDate('2026-01-01', -2)).toBe('2025-12-30');
    expect(shiftIsoDate('2026-11-26', 0)).toBe('2026-11-26');
  });

  it('formats relative day headers when no serveDate is set', () => {
    expect(formatDayHeader(0)).toEqual({
      label: 'Day of',
      relativeLabel: 'Day of',
    });
    expect(formatDayHeader(-1)).toEqual({
      label: 'Day before',
      relativeLabel: 'Day before',
    });
    expect(formatDayHeader(-3)).toEqual({
      label: '3 days before',
      relativeLabel: '3 days before',
    });
  });

  it('formats calendar day headers and short chips when serveDate is set', () => {
    const dayBefore = formatDayHeader(-1, '2026-11-26');
    expect(dayBefore.isoDate).toBe('2026-11-25');
    expect(dayBefore.relativeLabel).toBe('Day before');
    expect(dayBefore.label).toContain('Nov');
    expect(dayBefore.label).toContain('25');

    const chip = formatShortDayChip(-1, '2026-11-26');
    expect(chip).toContain('25');
    expect(formatShortDayChip(0)).toBe('Day of');
    expect(formatShortDayChip(-2)).toBe('Day -2');
  });

  it('formats clock times and handles prior-day midnight wrap cleanly', () => {
    expect(formatClockTime('18:00', 120)).toMatch(/4:00\s*PM/i);
    expect(formatClockTime('18:00', 0)).toMatch(/6:00\s*PM/i);
    const wrapped = formatClockTime('01:00', 120);
    expect(wrapped).toMatch(/Prev day/i);
    expect(wrapped).toMatch(/11:00\s*PM/i);
  });

  it('formats clock windows and falls back gracefully on multi-day spans', () => {
    const range = formatClockWindow('18:00', 240, 120);
    expect(range).toMatch(/2:00\s*PM/i);
    expect(range).toMatch(/4:00\s*PM/i);

    const openStart = formatClockWindow('18:00', undefined, 240);
    expect(openStart).toMatch(/Before\s+2:00\s*PM/i);
  });

  it('formats meal date/time summary for full, partial, and empty inputs', () => {
    const both = formatMealDateTimeSummary('2026-11-26', '17:30');
    expect(both).toContain('Nov');
    expect(both).toContain('26');
    expect(both).toMatch(/5:30\s*PM/i);

    const dateOnly = formatMealDateTimeSummary('2026-11-26', undefined);
    expect(dateOnly).toContain('Nov');
    expect(dateOnly).not.toContain('·');

    const timeOnly = formatMealDateTimeSummary(undefined, '18:00');
    expect(timeOnly).toMatch(/6:00\s*PM/i);

    expect(formatMealDateTimeSummary(undefined, undefined)).toBeUndefined();
    expect(formatMealDateTimeSummary('bad', 'bad')).toBeUndefined();
  });

  it('formats rounded task start cues and "Between X and Y" ranges with and without serveTime', () => {
    expect(formatTaskStartCue(294, '19:00')).toMatch(/^~2:05\s*PM$/i);
    expect(formatTaskStartCue(294)).toBe('~4 hr 55 min before');
    expect(formatTaskStartCue(120)).toBe('~2 hr before');
    expect(formatTaskStartCue(10, '19:00')).toBeUndefined();

    // Range >= 10 min renders "Between X and Y"
    expect(formatTaskStartCue(294, '19:00', 210, 315)).toMatch(
      /^Between 1:45\s*PM and 3:30\s*PM$/i,
    );
    expect(formatTaskStartCue(294, undefined, 210, 315)).toBe(
      'Between 3 hr 30 min and 5 hr 15 min before',
    );
    // Tiny spread (< 10 min) stays a single rounded cue
    expect(formatTaskStartCue(60, '19:00', 58, 62)).toMatch(/^~6:00\s*PM$/i);
  });
});
