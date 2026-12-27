import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase } from '$lib/db/idb';
import {
  allDraftKeys,
  allImageHashes,
  allMeals,
  allRecipes,
  allSessions,
  deleteDraft,
  deleteMeal,
  deleteRecipe,
  getDraft,
  getGroceryList,
  getImage,
  getRecipe,
  getSession,
  mergeArchive,
  pruneOrphanImages,
  putDraft,
  putGroceryList,
  putImage,
  putMeal,
  putRecipe,
  putSession,
} from '$lib/db/operations';
import type {
  GroceryListRecord,
  ImageRecord,
  MealRecord,
  RecipeRecord,
} from '$lib/types';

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

  it('stores, reads, and LWW-merges the global grocery list in IDB v4', async () => {
    expect(await getGroceryList()).toBeUndefined();

    // Untouched updatedAt: 0 grocery never writes or reports merged
    const emptyZero = await mergeArchive({
      recipes: [],
      meals: [],
      images: [],
      grocery: { id: 'global', updatedAt: 0, recipes: [], manualItems: [] },
    });
    expect(emptyZero.groceryMerged).toBe(false);
    expect(await getGroceryList()).toBeUndefined();

    const local: GroceryListRecord = {
      id: 'global',
      updatedAt: 2000,
      recipes: [
        {
          recipeId: '00000000-0000-4000-8000-000000000001',
          scale: 2,
          addedAt: 1500,
          checkedShopKeys: ['unsalted butter'],
        },
      ],
      manualItems: [
        { id: 'm1', text: 'Paper towels', checked: false, addedAt: 1600 },
      ],
    };
    await putGroceryList(local);
    expect(await getGroceryList()).toEqual(local);

    // Archive without grocery preserves existing local grocery
    const omitted = await mergeArchive({ recipes: [], meals: [], images: [] });
    expect(omitted.groceryMerged).toBe(false);
    expect(await getGroceryList()).toEqual(local);

    // Stale remote does not overwrite
    const staleSummary = await mergeArchive({
      recipes: [],
      meals: [],
      images: [],
      grocery: { ...local, updatedAt: 1000, manualItems: [] },
    });
    expect(staleSummary.groceryMerged).toBe(false);
    expect((await getGroceryList())?.manualItems).toHaveLength(1);

    // Newer remote overwrites (including an explicitly emptied list with updatedAt > 0)
    const newerSummary = await mergeArchive({
      recipes: [],
      meals: [],
      images: [],
      grocery: { id: 'global', updatedAt: 3000, recipes: [], manualItems: [] },
    });
    expect(newerSummary.groceryMerged).toBe(true);
    expect(await getGroceryList()).toEqual({
      id: 'global',
      updatedAt: 3000,
      recipes: [],
      manualItems: [],
    });
  });

  it('lists all sessions and LWW-merges cook and meal prep sessions in mergeArchive', async () => {
    const key =
      'meal:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:11111111-1111-4111-8111-111111111111';
    const local = {
      key,
      scale: 1,
      checkedIngredientIds: ['ing-1'],
      checkedGroupIds: ['g1:0'],
      checkedShopKeys: [],
      updatedAt: 2000,
    };
    await putSession(local);
    expect(await allSessions()).toEqual([local]);

    // Stale incoming session does not overwrite
    const stale = await mergeArchive({
      recipes: [],
      meals: [],
      images: [],
      sessions: [{ ...local, checkedGroupIds: [], updatedAt: 1500 }],
    });
    expect(stale.sessionsMerged).toBe(0);
    expect((await getSession(key))?.checkedGroupIds).toEqual(['g1:0']);

    // Newer incoming session overwrites (including unchecking)
    const newer = await mergeArchive({
      recipes: [],
      meals: [],
      images: [],
      sessions: [{ ...local, checkedGroupIds: [], updatedAt: 3000 }],
    });
    expect(newer.sessionsMerged).toBe(1);
    expect((await getSession(key))?.checkedGroupIds).toEqual([]);
  });

  it('strips history on deleteRecipe tombstones, unions histories in mergeArchive, and retains historical photos in pruneOrphanImages', async () => {
    const id = '00000000-0000-4000-8000-000000000099';
    const baseSnap = {
      name: 'Tart',
      source: '',
      yield: { min: 4, unit: 'servings' },
      difficulty: 'easy' as const,
      equipment: ['Skillet'],
      groups: [],
    };
    const local: RecipeRecord = makeRecipe({
      id,
      updatedAt: 2000,
      name: 'Tart Local',
      imageHash: 'img-live',
      history: [
        {
          id: 'rev-local',
          savedAt: 2000,
          comment: 'Local edit',
          snapshot: { ...baseSnap, name: 'Tart Local', imageHash: 'img-live' },
        },
        {
          id: 'rev-old',
          savedAt: 1000,
          snapshot: { ...baseSnap, name: 'Tart Old', imageHash: 'img-hist' },
        },
      ],
    });
    await putRecipe(local);

    const makeImg = (hash: string): ImageRecord => ({
      hash,
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      mimeType: 'image/webp',
      width: 10,
      height: 10,
      byteLength: 3,
    });
    await putImage(makeImg('img-live'));
    await putImage(makeImg('img-hist'));
    await putImage(makeImg('img-orphan'));

    // pruneOrphanImages keeps both live and historical image blobs, removes true orphan
    const pruned = await pruneOrphanImages();
    expect(pruned).toBe(1);
    expect(await allImageHashes()).toEqual(['img-hist', 'img-live']);

    // Merging older incoming with its own history unions into local without bumping local updatedAt
    const olderRemote: RecipeRecord = makeRecipe({
      id,
      updatedAt: 1500,
      name: 'Tart Remote Older',
      history: [
        {
          id: 'rev-remote-offline',
          savedAt: 1500,
          comment: 'Remote offline edit',
          snapshot: { ...baseSnap, name: 'Tart Remote Older' },
        },
      ],
    });
    const merge1 = await mergeArchive({ recipes: [olderRemote], meals: [], images: [] });
    expect(merge1.recipesMerged).toBe(1);
    const after1 = await getRecipe(id);
    expect(after1?.name).toBe('Tart Local');
    expect(after1?.updatedAt).toBe(2000);
    expect(after1?.history?.map((r) => r.id)).toEqual([
      'rev-local',
      'rev-remote-offline',
      'rev-old',
    ]);

    // Merging older incoming that backfills a comment on an existing revision persists the comment
    const commentBackfill: RecipeRecord = makeRecipe({
      id,
      updatedAt: 1500,
      name: 'Tart Remote Older',
      history: [
        {
          id: 'rev-old',
          savedAt: 1000,
          comment: 'Backfilled note',
          snapshot: { ...baseSnap, name: 'Tart Old', imageHash: 'img-hist' },
        },
      ],
    });
    const mergeBackfill = await mergeArchive({ recipes: [commentBackfill], meals: [], images: [] });
    expect(mergeBackfill.recipesMerged).toBe(1);
    const afterBackfill = await getRecipe(id);
    expect(afterBackfill?.history?.find((r) => r.id === 'rev-old')?.comment).toBe('Backfilled note');

    // Merging newer incoming from an older client (no history) keeps live incoming at history[0]
    const newerOlderClient: RecipeRecord = makeRecipe({
      id,
      updatedAt: 3000,
      name: 'Tart From Legacy Client',
    });
    const merge2 = await mergeArchive({ recipes: [newerOlderClient], meals: [], images: [] });
    expect(merge2.recipesMerged).toBe(1);
    const after2 = await getRecipe(id);
    expect(after2?.name).toBe('Tart From Legacy Client');
    expect(after2?.history?.[0].snapshot.name).toBe('Tart From Legacy Client');
    expect(after2?.history?.some((r) => r.id === 'rev-local')).toBe(true);

    // Tombstone strips history and allows historical image blobs to be pruned
    await deleteRecipe(id, 4000);
    const tomb = await getRecipe(id);
    expect(tomb?.deletedAt).toBe(4000);
    expect('history' in tomb!).toBe(false);
    expect(await pruneOrphanImages()).toBe(2);
    expect(await allImageHashes()).toEqual([]);
  });
});
