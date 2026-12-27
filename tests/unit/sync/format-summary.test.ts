import { describe, expect, it } from 'vitest';
import {
  formatMergeSummary,
  formatRelativeSyncTime,
} from '$lib/sync/format-summary';

describe('format-summary', () => {
  it('formats singular and plural merge counts with optional grocery list', () => {
    expect(
      formatMergeSummary({
        recipesMerged: 1,
        mealsMerged: 2,
        imagesMerged: 1,
        groceryMerged: false,
      }),
    ).toBe('1 recipe · 2 meals · 1 photo updated');

    expect(
      formatMergeSummary({
        recipesMerged: 3,
        mealsMerged: 0,
        imagesMerged: 4,
        groceryMerged: true,
      }),
    ).toBe('3 recipes · 0 meals · 4 photos · grocery list updated');

    expect(
      formatMergeSummary({
        recipesMerged: 0,
        mealsMerged: 1,
        imagesMerged: 0,
        groceryMerged: false,
        sessionsMerged: 2,
      }),
    ).toBe('0 recipes · 1 meal · 0 photos · cook progress updated');
  });

  it('formats relative sync timestamps across seconds, minutes, hours, and days', () => {
    const now = 1_700_000_000_000;
    expect(formatRelativeSyncTime(now - 10_000, now)).toBe('just now');
    expect(formatRelativeSyncTime(now - 4 * 60_000, now)).toBe('4m ago');
    expect(formatRelativeSyncTime(now - 2 * 3_600_000, now)).toBe('2h ago');
    expect(formatRelativeSyncTime(now - 3 * 86_400_000, now)).toBe('3d ago');
  });
});
