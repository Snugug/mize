import { describe, expect, it } from 'vitest';
import { parseYieldString } from '$lib/nlp/yield';

describe('parseYieldString', () => {
  it('parses single numeric yields with units', () => {
    expect(parseYieldString('4 sandwiches')).toEqual({ min: 4, unit: 'sandwiches' });
    expect(parseYieldString('12')).toEqual({ min: 12, unit: 'servings' });
    expect(parseYieldString('2.5 quarts')).toEqual({ min: 2.5, unit: 'quarts' });
  });

  it('parses numeric range yields across hyphen, en-dash, and "to"', () => {
    expect(parseYieldString('6-8 portions')).toEqual({
      min: 6,
      max: 8,
      unit: 'portions',
    });
    expect(parseYieldString('4–6 servings')).toEqual({
      min: 4,
      max: 6,
      unit: 'servings',
    });
    expect(parseYieldString('2 to 4 loaves')).toEqual({
      min: 2,
      max: 4,
      unit: 'loaves',
    });
  });

  it('falls back cleanly on non-numeric or empty yield strings', () => {
    expect(parseYieldString('')).toEqual({ min: 4, unit: 'servings' });
    expect(parseYieldString('1 pie')).toEqual({ min: 1, unit: 'pie' });
    expect(parseYieldString('about a dozen')).toEqual({
      min: 4,
      unit: 'about a dozen',
    });
  });
});
