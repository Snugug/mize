import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MealRecord, MergeSummary, RecipeRecord } from '$lib/types';

const postedCalls: Array<{ method: string; args: unknown[] }> = [];
let nextMergeSummary: MergeSummary = {
  recipesMerged: 1,
  mealsMerged: 0,
  imagesMerged: 0,
  groceryMerged: false,
};

vi.mock('$lib/db/rpc', () => ({
  channel: () => async (method: string, args: unknown[]) => {
    postedCalls.push({ method, args });
    if (method === 'mergeArchive') return nextMergeSummary;
    return undefined;
  },
}));

vi.mock('$lib/pwa/storage.svelte', () => ({
  ensurePersistentStorage: vi.fn(async () => true),
  isQuotaExceededError: () => false,
  reclaimSafeStorage: vi.fn(async () => false),
  refreshStorageEstimate: vi.fn(async () => null),
  storageState: {
    supported: false,
    persisted: false,
    usageBytes: null,
    quotaBytes: null,
    quotaError: false,
  },
}));

vi.stubGlobal(
  'Worker',
  class FakeWorker {
    constructor() {}
  },
);

import { database, onCookbookMutated } from '$lib/db/client';

const sampleRecipe: RecipeRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  updatedAt: 1000,
  name: 'Soup',
  source: '',
  yield: { min: 2, unit: 'servings' },
  difficulty: 'easy',
  equipment: [],
  rating: 0,
  favorite: false,
  groups: [],
};

const sampleMeal: MealRecord = {
  id: '22222222-2222-4222-8222-222222222222',
  updatedAt: 1000,
  name: 'Dinner',
  items: [],
  checkedShopKeys: [],
};

describe('database mutation subscription', () => {
  beforeEach(() => {
    postedCalls.length = 0;
    nextMergeSummary = {
      recipesMerged: 1,
      mealsMerged: 0,
      imagesMerged: 0,
      groceryMerged: false,
    };
  });

  it('notifies on syncable writes and skips local-only writes, remote merges, and 0-change merges', async () => {
    let count = 0;
    const unsub = onCookbookMutated(() => {
      count += 1;
    });

    await database.putRecipe(sampleRecipe);
    await database.deleteRecipe(sampleRecipe.id);
    await database.putMeal(sampleMeal);
    await database.deleteMeal(sampleMeal.id);
    await database.putGroceryList({
      id: 'global',
      updatedAt: 2000,
      recipes: [],
      manualItems: [],
    });
    await database.putSession({
      key: `recipe:${sampleRecipe.id}`,
      scale: 1,
      checkedIngredientIds: [],
      checkedGroupIds: ['g1:0'],
      checkedShopKeys: [],
      updatedAt: 1000,
    });
    await database.deleteSession(`recipe:${sampleRecipe.id}`);
    await database.mergeArchive({ recipes: [sampleRecipe], meals: [], images: [] });
    nextMergeSummary = {
      recipesMerged: 0,
      mealsMerged: 0,
      imagesMerged: 0,
      groceryMerged: false,
      sessionsMerged: 1,
    };
    await database.mergeArchive({ recipes: [], meals: [], images: [], sessions: [] });
    expect(count).toBe(9);

    // Local-only writes and remote merges must NOT fire onCookbookMutated
    await database.putImage({
      hash: 'a1b2c3d4e5f60718',
      blob: new Blob([new Uint8Array([1, 2])]),
      mimeType: 'image/webp',
      width: 10,
      height: 10,
      byteLength: 2,
    });
    await database.putDraft({
      key: 'recipe:new',
      updatedAt: 1000,
      name: 'Draft',
      source: '',
      yieldInput: '2',
      difficulty: 'easy',
      equipmentInput: '',
      rating: 0,
      favorite: false,
      groups: [],
    });
    await database.putSecret('gdrive-token', '{}');
    await database.mergeArchiveRemote({
      recipes: [sampleRecipe],
      meals: [],
      images: [],
    });

    // No-op external mergeArchive (0 changes) must also NOT fire
    nextMergeSummary = {
      recipesMerged: 0,
      mealsMerged: 0,
      imagesMerged: 0,
      groceryMerged: false,
      sessionsMerged: 0,
    };
    await database.mergeArchive({ recipes: [], meals: [], images: [] });
    expect(count).toBe(9);

    unsub();
    await database.putRecipe(sampleRecipe);
    expect(count).toBe(9);
  });
});
