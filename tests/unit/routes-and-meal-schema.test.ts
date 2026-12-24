import { describe, expect, it } from 'vitest';
import { parseLocation } from '$lib/state/routes';
import { packArchive, readArchive } from '$lib/sync/archive';
import type { MealRecord } from '$lib/types';

describe('meal plan route and archive schema', () => {
  it('parses ?mode=plan on /meal/:id', () => {
    expect(parseLocation('/meal/abc', '?mode=plan')).toEqual({
      name: 'meal-detail',
      id: 'abc',
      mode: 'plan',
      recipeId: undefined,
    });
  });

  it('keeps ?mode=shop and default cook on /meal/:id', () => {
    expect(parseLocation('/meal/abc', '?mode=shop')).toEqual({
      name: 'meal-detail',
      id: 'abc',
      mode: 'shop',
      recipeId: undefined,
    });
    expect(parseLocation('/meal/abc', '?r=rec-1')).toEqual({
      name: 'meal-detail',
      id: 'abc',
      mode: 'cook',
      recipeId: 'rec-1',
    });
  });

  it('preserves serveDate, serveTime, and plan overrides across archive pack/read', async () => {
    const meal: MealRecord = {
      id: '11111111-1111-4111-8111-111111111111',
      updatedAt: 1000,
      name: 'Thanksgiving',
      serveDate: '2026-11-26',
      serveTime: '17:30',
      items: [],
      checkedShopKeys: [],
      plan: {
        strategy: 'auto',
        overrides: { 'r1:g1': { dayOffset: -1 } },
        checkedSyntheticIds: ['reheat:r1:g1'],
      },
    };
    const packed = await packArchive({ recipes: [], meals: [meal], images: [] });
    const unpacked = readArchive(packed);
    expect(unpacked.meals).toHaveLength(1);
    expect(unpacked.meals[0].serveDate).toBe('2026-11-26');
    expect(unpacked.meals[0].serveTime).toBe('17:30');
    expect(unpacked.meals[0].plan?.overrides?.['r1:g1']).toEqual({
      dayOffset: -1,
    });
    expect(unpacked.meals[0].plan?.checkedSyntheticIds).toEqual([
      'reheat:r1:g1',
    ]);
  });
});
