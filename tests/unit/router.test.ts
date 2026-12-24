import { describe, expect, it } from 'vitest';
import { parseLocation } from '$lib/state/routes';

describe('Navigation API path router parsing', () => {
  it('parses root, recipes, meals, query modes, and sync deep links without hashes', () => {
    expect(parseLocation('/')).toEqual({ name: 'library' });
    expect(parseLocation('/recipe/new')).toEqual({ name: 'recipe-new' });
    expect(parseLocation('/recipe/abc-123')).toEqual({
      name: 'recipe-detail',
      id: 'abc-123',
      mode: 'cook',
    });
    expect(parseLocation('/recipe/abc-123', '?mode=shop')).toEqual({
      name: 'recipe-detail',
      id: 'abc-123',
      mode: 'shop',
    });
    expect(parseLocation('/recipe/abc-123/edit')).toEqual({
      name: 'recipe-edit',
      id: 'abc-123',
    });
    expect(parseLocation('/meals')).toEqual({ name: 'meals' });
    expect(parseLocation('/grocery')).toEqual({ name: 'grocery' });
    expect(parseLocation('/meal/m-1', '?mode=shop&r=abc-123')).toEqual({
      name: 'meal-detail',
      id: 'm-1',
      mode: 'shop',
      recipeId: 'abc-123',
    });
    expect(parseLocation('/sync/AB12CD34')).toEqual({
      name: 'sync',
      code: 'AB12CD34',
    });
  });
});
