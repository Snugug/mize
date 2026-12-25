import { describe, expect, it } from 'vitest';
import {
  buildCookSessionRecord,
  buildRecipeDetailUrl,
  buildRecipeEditUrl,
  shouldUseLocalShopFallback,
  toggleStringInList,
} from '$lib/state/recipe-view-helpers';

describe('recipe-view-helpers', () => {
  it('builds detail URLs preserving mode and variant query parameters', () => {
    expect(buildRecipeDetailUrl('r1')).toBe('/recipe/r1');
    expect(buildRecipeDetailUrl('r1', { mode: 'cook' })).toBe('/recipe/r1');
    expect(buildRecipeDetailUrl('r1', { mode: 'shop' })).toBe(
      '/recipe/r1?mode=shop',
    );
    expect(buildRecipeDetailUrl('r1', { variantId: 'coffee' })).toBe(
      '/recipe/r1?v=coffee',
    );
    expect(
      buildRecipeDetailUrl('r1', { mode: 'shop', variantId: 'coffee' }),
    ).toBe('/recipe/r1?mode=shop&v=coffee');
  });

  it('builds edit URLs preserving optional variant query parameter', () => {
    expect(buildRecipeEditUrl('r1')).toBe('/recipe/r1/edit');
    expect(buildRecipeEditUrl('r1', 'coffee')).toBe(
      '/recipe/r1/edit?v=coffee',
    );
  });

  it('toggles string items immutably', () => {
    expect(toggleStringInList(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(toggleStringInList(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('builds CookSessionRecord omitting empty excludedOptionalGroupIds', () => {
    const clean = buildCookSessionRecord({
      key: 'recipe:r1',
      scale: 2,
      checkedIngredientIds: ['i1'],
      checkedGroupIds: ['g1:0'],
      checkedShopKeys: ['sugar'],
      excludedOptionalGroupIds: [],
      updatedAt: 100,
    });
    expect(clean).toEqual({
      key: 'recipe:r1',
      scale: 2,
      checkedIngredientIds: ['i1'],
      checkedGroupIds: ['g1:0'],
      checkedShopKeys: ['sugar'],
      updatedAt: 100,
    });
    expect('excludedOptionalGroupIds' in clean).toBe(false);

    const withExclusions = buildCookSessionRecord({
      key: 'recipe:r1::coffee',
      scale: 1,
      checkedIngredientIds: [],
      checkedGroupIds: [],
      checkedShopKeys: [],
      excludedOptionalGroupIds: ['g-opt'],
      updatedAt: 200,
    });
    expect(withExclusions.excludedOptionalGroupIds).toEqual(['g-opt']);
  });

  it('determines per-key local shop fallback when linked meals exclude an optional step', () => {
    const linkedKeys = new Set(['milk', 'cream']);
    expect(shouldUseLocalShopFallback(true, true, linkedKeys, 'milk')).toBe(
      true,
    );
    expect(shouldUseLocalShopFallback(false, false, linkedKeys, 'milk')).toBe(
      true,
    );
    expect(shouldUseLocalShopFallback(false, true, linkedKeys, 'milk')).toBe(
      false,
    );
    expect(
      shouldUseLocalShopFallback(false, true, linkedKeys, 'chocolate chips'),
    ).toBe(true);
  });
});
