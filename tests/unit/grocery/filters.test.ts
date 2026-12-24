import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearGroceryScopeFilters,
  groceryFilters,
  readGroceryScopeFilters,
  setHidePurchased,
  syncGroceryFiltersFromStorage,
  writeGroceryScopeFilters,
} from '$lib/state/grocery-filters.svelte';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('sticky grocery filters store', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    syncGroceryFiltersFromStorage();
  });

  it('persists hidePurchased globally and reloads cleanly from storage', () => {
    expect(groceryFilters.hidePurchased).toBe(false);

    setHidePurchased(true);
    expect(groceryFilters.hidePurchased).toBe(true);
    expect(storage.getItem('mize:grocery:hide-purchased')).toBe('1');

    // Simulate a fresh load from persisted storage
    syncGroceryFiltersFromStorage();
    expect(groceryFilters.hidePurchased).toBe(true);

    setHidePurchased(false);
    expect(groceryFilters.hidePurchased).toBe(false);
    expect(storage.getItem('mize:grocery:hide-purchased')).toBe('0');
  });

  it('persists per-list filters independently for global, meal, and recipe scopes', () => {
    writeGroceryScopeFilters('global', {
      query: 'butter',
      mealIds: ['meal-1'],
      recipeIds: ['rec-1', 'rec-2'],
    });
    writeGroceryScopeFilters('meal:meal-1', {
      query: 'garlic',
      mealIds: [],
      recipeIds: ['rec-1'],
    });
    writeGroceryScopeFilters('recipe:rec-1', {
      query: 'salt',
      mealIds: [],
      recipeIds: [],
    });

    expect(readGroceryScopeFilters('global')).toEqual({
      query: 'butter',
      mealIds: ['meal-1'],
      recipeIds: ['rec-1', 'rec-2'],
    });
    expect(readGroceryScopeFilters('meal:meal-1')).toEqual({
      query: 'garlic',
      mealIds: [],
      recipeIds: ['rec-1'],
    });
    expect(readGroceryScopeFilters('recipe:rec-1')).toEqual({
      query: 'salt',
      mealIds: [],
      recipeIds: [],
    });
  });

  it('removes empty scope entries and recovers safely from malformed storage data', () => {
    writeGroceryScopeFilters('global', {
      query: 'tomato',
      mealIds: ['m1'],
      recipeIds: [],
    });
    clearGroceryScopeFilters('global');
    expect(readGroceryScopeFilters('global')).toEqual({
      query: '',
      mealIds: [],
      recipeIds: [],
    });
    expect(storage.getItem('mize:grocery:filters:global')).toBeNull();

    storage.setItem('mize:grocery:filters:meal:broken', '{not-json');
    expect(readGroceryScopeFilters('meal:broken')).toEqual({
      query: '',
      mealIds: [],
      recipeIds: [],
    });

    storage.setItem(
      'mize:grocery:filters:meal:sanitized',
      JSON.stringify({
        query: 42,
        mealIds: ['m1', 9, '', 'm1'],
        recipeIds: ['r1', null, 'r1'],
      }),
    );
    expect(readGroceryScopeFilters('meal:sanitized')).toEqual({
      query: '',
      mealIds: ['m1'],
      recipeIds: ['r1'],
    });
  });
});
