import { describe, expect, it } from 'vitest';
import {
  formatTimeSpan,
  formatTimeSpanInput,
  mergeParsedTimes,
  parseProcedureTimes,
  parseTimeSpanInput,
  splitProcedureLines,
  sumRecipeTimes,
} from '$lib/nlp/times';
import { formatTotalTime } from '$lib/nlp/total-time';
import type { RecipeGroup } from '$lib/types';

describe('parseProcedureTimes', () => {
  it('classifies simmer and bake as inactive time', () => {
    const a = parseProcedureTimes(
      'Combine stock and dried mushrooms in a saucepan. Bring to a simmer for 15 minutes.',
    );
    expect(a.inactive).toEqual({ minMinutes: 15 });
    expect(a.active).toBeUndefined();

    const b = parseProcedureTimes(
      'Cover tightly with foil and bake for 50–60 minutes until golden brown, removing foil for the final 20 minutes.',
    );
    expect(b.inactive).toEqual({ minMinutes: 50, maxMinutes: 60 });
  });

  it('classifies saute, swirl, and cook-until-fragrant as active time', () => {
    const res = parseProcedureTimes(
      'Sauté the onions until translucent (about 4 minutes). Add garlic, thyme, and sage and cook until fragrant (about 1 minute).',
    );
    expect(res.active).toEqual({ minMinutes: 5 });
  });

  it('classifies cool and rest as rest time', () => {
    const res = parseProcedureTimes(
      'Remove from the oven, let cool for 10 minutes, and serve.',
    );
    expect(res.rest).toEqual({ minMinutes: 10 });
  });

  it('handles hours + minutes and seconds cleanly', () => {
    const res = parseProcedureTimes(
      'Roast for 1 hour 30 minutes, then let rest for 15 minutes.',
    );
    expect(res.inactive).toEqual({ minMinutes: 90 });
    expect(res.rest).toEqual({ minMinutes: 15 });
  });

  it('honors explicit inline time annotations over heuristics', () => {
    const res = parseProcedureTimes(
      'Active: 5 min | Inactive: 20–25 min | Rest: 10 min\nBoil lobsters for 8 minutes.',
    );
    expect(res.active).toEqual({ minMinutes: 5 });
    expect(res.inactive).toEqual({ minMinutes: 20, maxMinutes: 25 });
    expect(res.rest).toEqual({ minMinutes: 10 });
  });

  it('sums times across recipe groups and formats cleanly', () => {
    const groups: RecipeGroup[] = [
      {
        id: 'g1',
        ingredients: [],
        procedure: '',
        times: { active: { minMinutes: 5 }, inactive: { minMinutes: 15 } },
      },
      {
        id: 'g2',
        ingredients: [],
        procedure: '',
        times: {
          active: { minMinutes: 10 },
          inactive: { minMinutes: 50, maxMinutes: 60 },
          rest: { minMinutes: 10 },
        },
      },
    ];
    const totals = sumRecipeTimes(groups);
    expect(totals.active).toEqual({ minMinutes: 15 });
    expect(totals.inactive).toEqual({ minMinutes: 65, maxMinutes: 75 });
    expect(totals.rest).toEqual({ minMinutes: 10 });
    expect(formatTimeSpan(totals.active)).toBe('15 min');
    expect(formatTimeSpan(totals.inactive)).toBe('1 hr 5 min–1 hr 15 min');
  });

  it('parses and formats manual single and range time inputs', () => {
    expect(parseTimeSpanInput('15')).toEqual({ minMinutes: 15 });
    expect(parseTimeSpanInput('20-25')).toEqual({ minMinutes: 20, maxMinutes: 25 });
    expect(parseTimeSpanInput('50–60 min')).toEqual({ minMinutes: 50, maxMinutes: 60 });
    expect(parseTimeSpanInput('1-1.5 hr')).toEqual({ minMinutes: 60, maxMinutes: 90 });
    expect(parseTimeSpanInput('')).toBeUndefined();

    expect(formatTimeSpanInput({ minMinutes: 15 })).toBe('15');
    expect(formatTimeSpanInput({ minMinutes: 50, maxMinutes: 60 })).toBe('50–60');
  });

  it('parses fractional hour ranges in procedure prose', () => {
    const res = parseProcedureTimes('Braise for 1½–2 hours until tender.');
    expect(res.inactive).toEqual({ minMinutes: 90, maxMinutes: 120 });
  });

  it('splits multiline procedures into individual checkable lines', () => {
    expect(
      splitProcedureLines('- Preheat oven to 375°F.\n\n* Sauté onions.\nBake until golden.'),
    ).toEqual([
      'Preheat oven to 375°F.',
      'Sauté onions.',
      'Bake until golden.',
    ]);
  });

  it('parses cross-unit and natural-language ranges including days', () => {
    const brine = parseProcedureTimes(
      'Refrigerate uncovered for at least 24 hours and up to 4 days.',
    );
    expect(brine.inactive).toEqual({ minMinutes: 1440, maxMinutes: 5760 });
    expect(formatTimeSpan(brine.inactive)).toBe('1 day–4 days');

    const proof = parseProcedureTimes(
      'Let dough rise between 45 minutes and 1 hour 30 minutes.',
    );
    expect(proof.inactive).toEqual({ minMinutes: 45, maxMinutes: 90 });

    const marinate = parseProcedureTimes(
      'Marinate for at least 2 hours, up to 24 hours in the fridge.',
    );
    expect(marinate.inactive).toEqual({ minMinutes: 120, maxMinutes: 1440 });

    const chill = parseProcedureTimes('Chill for 30 minutes to 1 hour.');
    expect(chill.inactive).toEqual({ minMinutes: 30, maxMinutes: 60 });

    const days = parseProcedureTimes('Cure for 2–4 days before slicing.');
    expect(days.inactive).toEqual({ minMinutes: 2880, maxMinutes: 5760 });
  });

  it('does not merge separate action durations joined by "and" into one range', () => {
    const res = parseProcedureTimes('Bake for 20 minutes and cool for 10 minutes.');
    expect(res.inactive).toEqual({ minMinutes: 20 });
    expect(res.rest).toEqual({ minMinutes: 10 });
  });

  it('parses and formats cross-unit manual time range inputs', () => {
    expect(parseTimeSpanInput('at least 24 hours and up to 4 days')).toEqual({
      minMinutes: 1440,
      maxMinutes: 5760,
    });
    expect(parseTimeSpanInput('24h–4d')).toEqual({
      minMinutes: 1440,
      maxMinutes: 5760,
    });
    expect(parseTimeSpanInput('30m to 1h')).toEqual({
      minMinutes: 30,
      maxMinutes: 60,
    });
    expect(formatTimeSpanInput({ minMinutes: 1440, maxMinutes: 5760 })).toBe(
      '1 day–4 days',
    );
  });

  it('merges parsed times per field without overwriting manually set fields', () => {
    const manualActive = {
      active: { minMinutes: 10 },
      manualFields: { active: true },
    };
    const merged = mergeParsedTimes(
      manualActive,
      'Chop vegetables, then simmer for 20 minutes and rest for 5 minutes.',
    );
    expect(merged.active).toEqual({ minMinutes: 10 });
    expect(merged.inactive).toEqual({ minMinutes: 20 });
    expect(merged.rest).toEqual({ minMinutes: 5 });
    expect(merged.manualFields).toEqual({ active: true });
  });

  it('formats smart total time for same-day and multi-day recipes', () => {
    const empty: RecipeGroup[] = [
      { id: 'e', ingredients: [], procedure: '', times: {} },
    ];
    expect(formatTotalTime(empty)).toBeUndefined();

    const sameDay: RecipeGroup[] = [
      {
        id: 'g1',
        ingredients: [],
        procedure: '',
        times: { active: { minMinutes: 14 }, inactive: { minMinutes: 15 } },
      },
      {
        id: 'g2',
        ingredients: [],
        procedure: '',
        times: {
          inactive: { minMinutes: 50, maxMinutes: 60 },
          rest: { minMinutes: 10 },
        },
      },
    ];
    expect(formatTotalTime(sameDay)).toBe('1 hr 29 min–1 hr 39 min');

    const overnight: RecipeGroup[] = [
      {
        id: 'g1',
        ingredients: [],
        procedure: '',
        times: { active: { minMinutes: 30 }, inactive: { minMinutes: 1440 } },
      },
      {
        id: 'g2',
        ingredients: [],
        procedure: '',
        times: { inactive: { minMinutes: 90 } },
      },
    ];
    expect(formatTotalTime(overnight)).toBe('2 hr over 2 days');

    const multiDayRange: RecipeGroup[] = [
      {
        id: 'g1',
        ingredients: [],
        procedure: '',
        times: {
          active: { minMinutes: 20 },
          inactive: { minMinutes: 1440, maxMinutes: 5760 },
        },
      },
      {
        id: 'g2',
        ingredients: [],
        procedure: '',
        times: {
          active: { minMinutes: 10 },
          inactive: { minMinutes: 90 },
          rest: { minMinutes: 30 },
        },
      },
    ];
    expect(formatTotalTime(multiDayRange)).toBe('2 hr 30 min over 2–4 days');

    const cureOnly: RecipeGroup[] = [
      {
        id: 'g1',
        ingredients: [],
        procedure: '',
        times: { inactive: { minMinutes: 2880, maxMinutes: 5760 } },
      },
    ];
    expect(formatTotalTime(cureOnly)).toBe('2 days–4 days');
  });

  it('ignores leftover storage and optional make-ahead duration notes', () => {
    const t = parseProcedureTimes(
      'Roast at 250°F for 3 hours. Rest 30 minutes. Leftovers keep in the refrigerator for up to 4 days.',
    );
    expect(t.inactive).toEqual({ minMinutes: 180 });
    expect(t.rest).toEqual({ minMinutes: 30 });

    const ahead = parseProcedureTimes(
      'Mix dough for 15 minutes. Can be made up to 3 days ahead.',
    );
    expect(ahead.active).toEqual({ minMinutes: 15 });
    expect(ahead.inactive).toBeUndefined();
  });

  it('collapses ranges whose rounded min and max format identically to a single value', () => {
    // e.g. 12 min + 10–25 sec => 12.17–12.42 min, both round to 12 min
    expect(formatTimeSpan({ minMinutes: 12.17, maxMinutes: 12.42 })).toBe('12 min');
    expect(formatTimeSpan({ minMinutes: 11.75, maxMinutes: 12.25 })).toBe('12 min');
    expect(formatTimeSpan({ minMinutes: 12, maxMinutes: 12 })).toBe('12 min');
    // Multi-day sub-hour spread that rounds to the same day label
    expect(formatTimeSpan({ minMinutes: 1440, maxMinutes: 1460 })).toBe('1 day');
    // 1 day 23 hr 50 min rolls over cleanly instead of "1 day 24 hr"
    expect(formatTimeSpan({ minMinutes: 2870 })).toBe('2 days');
    // Manual input formatter collapses sub-hundredth ranges too
    expect(formatTimeSpanInput({ minMinutes: 12.001, maxMinutes: 12.004 })).toBe('12');
    // Distinct rounded endpoints still format as a range
    expect(formatTimeSpan({ minMinutes: 11.4, maxMinutes: 12.6 })).toBe('11 min–13 min');
  });
});
