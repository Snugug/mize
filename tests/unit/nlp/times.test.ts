import { describe, expect, it } from 'vitest';
import {
  formatTimeSpan,
  formatTimeSpanInput,
  parseProcedureTimes,
  parseTimeSpanInput,
  splitProcedureLines,
  sumRecipeTimes,
} from '$lib/nlp/times';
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
});
