import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase } from '$lib/db/idb';
import {
  allDraftKeys,
  allImageHashes,
  allMeals,
  allRecipes,
  deleteDraft,
  deleteMeal,
  deleteRecipe,
  getDraft,
  getImage,
  getRecipe,
  getSession,
  mergeArchive,
  putDraft,
  putImage,
  putMeal,
  putRecipe,
  putSession,
} from '$lib/db/operations';
import type { ImageRecord, MealRecord, RecipeRecord } from '$lib/types';

function makeRecipe(overrides: Partial<RecipeRecord> = {}): RecipeRecord {
  return {
    id: crypto.randomUUID(),
    updatedAt: 1000,
    name: 'Test Recipe',
    source: '',
    yield: { min: 4, unit: 'servings' },
    difficulty: 'easy',
    equipment: ['Skillet'],
    rating: 4,
    favorite: false,
    groups: [],
    ...overrides,
  };
}

function makeMeal(overrides: Partial<MealRecord> = {}): MealRecord {
  return {
    id: crypto.randomUUID(),
    updatedAt: 1000,
    name: 'Weeknight Dinner',
    items: [],
    checkedShopKeys: [],
    ...overrides,
  };
}

beforeEach(async () => {
  await resetDatabase();
});

describe('native IndexedDB storage operations', () => {
  it('stores, reads, updates, and tombstones recipes', async () => {
    const r = makeRecipe({ name: 'Dressing' });
    await putRecipe(r);

    const fetched = await getRecipe(r.id);
    expect(fetched?.name).toBe('Dressing');
    expect(await allRecipes()).toHaveLength(1);

    await deleteRecipe(r.id, 2000);
    expect(await allRecipes()).toHaveLength(0);

    const withDeleted = await allRecipes(true);
    expect(withDeleted).toHaveLength(1);
    expect(withDeleted[0].deletedAt).toBe(2000);
    expect(withDeleted[0].updatedAt).toBe(2000);
  });

  it('merges archive records with LWW timestamps and tombstones', async () => {
    const r1 = makeRecipe({ id: '00000000-0000-4000-8000-000000000001', name: 'Old', updatedAt: 1000 });
    const r2 = makeRecipe({ id: '00000000-0000-4000-8000-000000000002', name: 'NewerLocal', updatedAt: 3000 });
    await putRecipe(r1);
    await putRecipe(r2);

    const mLocal = makeMeal({
      id: '00000000-0000-4000-8000-000000000010',
      name: 'Local Meal',
      updatedAt: 1500,
    });
    await putMeal(mLocal);

    const summary = await mergeArchive({
      recipes: [
        { ...r1, name: 'UpdatedRemote', updatedAt: 2500 },
        { ...r2, name: 'StaleRemote', updatedAt: 2000 },
      ],
      meals: [
        makeMeal({
          id: '00000000-0000-4000-8000-000000000011',
          name: 'Remote Meal',
          updatedAt: 4000,
        }),
      ],
      images: [],
    });

    expect(summary.recipesMerged).toBe(1);
    expect(summary.mealsMerged).toBe(1);
    expect((await getRecipe(r1.id))?.name).toBe('UpdatedRemote');
    expect((await getRecipe(r2.id))?.name).toBe('NewerLocal');
    expect((await allMeals()).map((m) => m.name).sort()).toEqual([
      'Local Meal',
      'Remote Meal',
    ]);
  });

  it('deduplicates images by SHA-256 hash and persists cook sessions', async () => {
    const img: ImageRecord = {
      hash: 'abc123',
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      mimeType: 'image/webp',
      width: 400,
      height: 300,
      byteLength: 3,
    };
    await putImage(img);
    await putImage(img);

    expect(await allImageHashes()).toEqual(['abc123']);
    const loaded = await getImage('abc123');
    expect(loaded?.width).toBe(400);

    await putSession({
      key: 'recipe:r1',
      scale: 2,
      checkedIngredientIds: ['i1'],
      checkedGroupIds: ['g1'],
      checkedShopKeys: ['unsalted butter'],
      updatedAt: 1000,
    });
    const sess = await getSession('recipe:r1');
    expect(sess?.scale).toBe(2);
    expect(sess?.checkedIngredientIds).toEqual(['i1']);

    await deleteMeal('nonexistent', 1000);
  });

  it('stores, reads, lists, and deletes local recipe drafts without touching recipes store', async () => {
    await putDraft({
      key: 'recipe:new',
      updatedAt: 5000,
      name: 'In-Progress Sourdough',
      source: '',
      yieldInput: '2 loaves',
      difficulty: 'hard',
      equipmentInput: 'Dutch oven',
      rating: 0,
      favorite: false,
      groups: [],
    });

    expect(await allRecipes(true)).toHaveLength(0);
    expect(await allDraftKeys()).toEqual(['recipe:new']);

    const loaded = await getDraft('recipe:new');
    expect(loaded?.name).toBe('In-Progress Sourdough');
    expect(loaded?.yieldInput).toBe('2 loaves');

    await deleteDraft('recipe:new');
    expect(await getDraft('recipe:new')).toBeUndefined();
    expect(await allDraftKeys()).toEqual([]);
  });
});
