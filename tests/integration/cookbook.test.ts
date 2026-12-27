import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/db/client', async () => {
  const ops = await import('$lib/db/operations');
  return {
    database: { ...ops, mergeArchiveRemote: ops.mergeArchive },
    onCookbookMutated: () => () => {},
  };
});

import { resetDatabase } from '$lib/db/idb';
import * as ops from '$lib/db/operations';
import {
  aggregateIngredients,
  formatTotalTime,
  parseIngredientBlock,
  parseProcedureTimes,
  parseYieldString,
  scaleYield,
  sumRecipeTimes,
} from '$lib/nlp';
import {
  cookbook,
  createMeal,
  createMealWithRecipe,
  ensureImageUrl,
  getMealIdsForRecipe,
  hasDraft,
  loadCookbook,
  refreshDraftKeys,
  removeMeal,
  removeRecipe,
  saveMeal,
  saveRecipe,
  toggleRecipeInMeal,
  updateRecipeMeta,
} from '$lib/state/cookbook.svelte';
import type { RecipeRecord } from '$lib/types';

interface RecipeSeed {
  name: string;
  yieldInput: string;
  steps: Array<{ ingredients: string; procedure: string }>;
}

const DRESSING_SEED: RecipeSeed = {
  name: 'Brown Butter, Sage, and Wild Mushroom Dressing',
  yieldInput: '6-8 portions',
  steps: [
    {
      ingredients: '4 cups Mushroom stock\n5 Dried shiitake mushrooms',
      procedure: 'Simmer stock and dried mushrooms for 15 minutes.',
    },
    {
      ingredients: '2 tbsp Unsalted butter\n1 Large yellow onion, finely chopped',
      procedure: 'Sauté onion until translucent (about 4 minutes).',
    },
    {
      ingredients: '4 tbsp Unsalted butter\n700g Mixed wild mushrooms, sliced',
      procedure:
        'Melt butter and swirl for 5 minutes until nutty brown. Bake for 50-60 minutes, then let cool for 10 minutes.',
    },
  ],
};

const MAC_SEED: RecipeSeed = {
  name: 'Lobster Mac & Cheese',
  yieldInput: '4 portions',
  steps: [
    {
      ingredients: '2 Live Maine lobster',
      procedure: 'Boil lobsters for 8 minutes.',
    },
    {
      ingredients: '2 tbsp Unsalted butter, melted\n4 cups Shredded Gruyère cheese',
      procedure: 'Toss breadcrumbs with butter and bake for 15-20 minutes.',
    },
  ],
};

function toRecord(seed: RecipeSeed): RecipeRecord {
  return {
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    name: seed.name,
    source: '',
    yield: parseYieldString(seed.yieldInput),
    difficulty: 'medium',
    equipment: [],
    rating: 0,
    favorite: false,
    groups: seed.steps.map((s) => ({
      id: crypto.randomUUID(),
      ingredients: parseIngredientBlock(s.ingredients),
      procedure: s.procedure,
      times: parseProcedureTimes(s.procedure),
    })),
  };
}

beforeEach(async () => {
  await resetDatabase();
  cookbook.recipes = [];
  cookbook.meals = [];
  cookbook.draftKeys = [];
  cookbook.imageUrls = {};
  cookbook.ready = false;
  await loadCookbook();
});

describe('cookbook CRUD and meal workflows (fake-indexeddb)', () => {
  it('saves imported recipes, updates rating/favorite, scales, aggregates, and deletes', async () => {
    const dressing = toRecord(DRESSING_SEED);
    await saveRecipe(dressing);
    expect(cookbook.recipes).toHaveLength(1);

    await updateRecipeMeta(dressing.id, { rating: 5, favorite: true });
    expect(cookbook.recipes[0].rating).toBe(5);
    expect(cookbook.recipes[0].favorite).toBe(true);

    expect(scaleYield(dressing.yield, 2)).toBe('12–16 portions');
    expect(formatTotalTime(dressing.groups)).toBe('1 hr 24 min–1 hr 34 min');
    const times = sumRecipeTimes(dressing.groups);
    expect(times.active).toEqual({ minMinutes: 9 });
    expect(times.inactive).toEqual({ minMinutes: 65, maxMinutes: 75 });
    expect(times.rest).toEqual({ minMinutes: 10 });

    const shopAt2x = aggregateIngredients([
      {
        recipeName: dressing.name,
        scale: 2,
        ingredients: dressing.groups.flatMap((g) => g.ingredients),
      },
    ]);
    const butter = shopAt2x.find((i) => i.canonicalKey === 'unsalted butter');
    expect(butter?.amountSummary).toBe('¾ cup');

    await removeRecipe(dressing.id);
    expect(cookbook.recipes).toHaveLength(0);
  });

  it('manages meals, renames inline via saveMeal, and combines meal groceries', async () => {
    const dressing = toRecord(DRESSING_SEED);
    const mac = toRecord(MAC_SEED);
    await saveRecipe(dressing);
    await saveRecipe(mac);

    const dinner = await createMealWithRecipe('Dinner', dressing.id, 2);
    const brunch = await createMeal('Brunch', {
      serveDate: '2026-11-26',
      serveTime: '11:30',
    });
    expect(brunch.serveDate).toBe('2026-11-26');
    expect(brunch.serveTime).toBe('11:30');
    expect(cookbook.meals.map((m) => m.name)).toEqual(['Brunch', 'Dinner']);
    const persistedBrunch = cookbook.meals.find((m) => m.id === brunch.id)!;
    expect(persistedBrunch.serveDate).toBe('2026-11-26');
    expect(persistedBrunch.serveTime).toBe('11:30');

    // Invalid/empty date/time options are omitted cleanly
    const plain = await createMeal('Plain Lunch', {
      serveDate: '',
      serveTime: '99:99',
    });
    expect(plain.serveDate).toBeUndefined();
    expect(plain.serveTime).toBeUndefined();
    await removeMeal(plain.id);

    // Rename a meal directly and verify persistence
    await saveMeal({ ...brunch, name: 'Sunday Brunch' });
    expect(cookbook.meals.map((m) => m.name)).toEqual(['Dinner', 'Sunday Brunch']);

    // Add second recipe to Dinner and verify combined shopping list
    const added = await toggleRecipeInMeal(dinner.id, mac.id, 1);
    expect(added.added).toBe(true);
    expect(getMealIdsForRecipe(mac.id)).toEqual([dinner.id]);

    const updatedDinner = cookbook.meals.find((m) => m.id === dinner.id)!;
    const combined = aggregateIngredients(
      updatedDinner.items.map((item) => {
        const r = cookbook.recipes.find((rec) => rec.id === item.recipeId)!;
        return {
          recipeName: r.name,
          scale: item.scale,
          ingredients: r.groups.flatMap((g) => g.ingredients),
        };
      }),
    );
    const mealButter = combined.find((i) => i.canonicalKey === 'unsalted butter');
    expect(mealButter?.amountSummary).toBe('⅞ cup');
    expect(mealButter?.sources).toEqual([
      'Brown Butter, Sage, and Wild Mushroom Dressing',
      'Lobster Mac & Cheese',
    ]);

    await removeMeal(brunch.id);
    expect(cookbook.meals.map((m) => m.name)).toEqual(['Dinner']);
  });

  it('keeps recipe scaling scoped per meal and isolated from standalone recipe sessions', async () => {
    const dressing = toRecord(DRESSING_SEED);
    await saveRecipe(dressing);

    const dinner = await createMealWithRecipe('Dinner', dressing.id, 1);
    const lunch = await createMealWithRecipe('Lunch', dressing.id, 1);

    await ops.putSession({
      key: `recipe:${dressing.id}`,
      scale: 1,
      checkedIngredientIds: [],
      checkedGroupIds: [],
      checkedShopKeys: [],
      updatedAt: Date.now(),
    });

    await saveMeal({
      ...dinner,
      items: dinner.items.map((i) =>
        i.recipeId === dressing.id ? { ...i, scale: 3 } : i,
      ),
    });

    const reloadedDinner = cookbook.meals.find((m) => m.id === dinner.id)!;
    const reloadedLunch = cookbook.meals.find((m) => m.id === lunch.id)!;
    const standaloneSession = await ops.getSession(`recipe:${dressing.id}`);

    expect(reloadedDinner.items[0].scale).toBe(3);
    expect(reloadedLunch.items[0].scale).toBe(1);
    expect(standaloneSession?.scale).toBe(1);
  });

  it('tracks in-progress drafts separately from saved recipes', async () => {
    await ops.putDraft({
      key: 'recipe:new',
      updatedAt: Date.now(),
      name: 'Unfinished Brioche',
      source: '',
      yieldInput: '2 loaves',
      difficulty: 'medium',
      equipmentInput: '',
      rating: 0,
      favorite: false,
      groups: [],
    });
    await refreshDraftKeys();

    expect(cookbook.recipes).toHaveLength(0);
    expect(hasDraft('recipe:new')).toBe(true);

    await ops.deleteDraft('recipe:new');
    await refreshDraftKeys();
    expect(hasDraft('recipe:new')).toBe(false);
  });

  it('saveRecipe enforces strictly monotonic updatedAt under forward clock skew', async () => {
    const futureTs = Date.now() + 60_000;
    const seeded: RecipeRecord = {
      id: crypto.randomUUID(),
      updatedAt: futureTs,
      name: 'Clock Skew Soup',
      source: '',
      yield: { min: 2, unit: 'servings' },
      difficulty: 'easy',
      equipment: [],
      rating: 0,
      favorite: false,
      groups: [],
    };
    await ops.putRecipe(seeded);
    await loadCookbook();

    await saveRecipe({ ...seeded, name: 'Updated Soup' });
    const stored = await ops.getRecipe(seeded.id);
    expect(stored?.name).toBe('Updated Soup');
    expect(stored!.updatedAt).toBeGreaterThan(futureTs);
  });

  it('prevents an in-flight loadCookbook() from clobbering optimistic updateRecipeMeta writes', async () => {
    const seeded: RecipeRecord = {
      id: crypto.randomUUID(),
      updatedAt: Date.now() - 1000,
      name: 'Race Pasta',
      source: '',
      yield: { min: 2, unit: 'servings' },
      difficulty: 'easy',
      equipment: [],
      rating: 0,
      favorite: false,
      groups: [],
    };
    await ops.putRecipe(seeded);
    await loadCookbook();

    // Start background load and immediately mutate optimistically before it resolves
    const staleLoad = loadCookbook();
    await updateRecipeMeta(seeded.id, { favorite: true, rating: 5 });
    await staleLoad;

    const current = cookbook.recipes.find((r) => r.id === seeded.id);
    expect(current?.favorite).toBe(true);
    expect(current?.rating).toBe(5);
  });

  it('keeps Recent sort (editedAt) unchanged when favoriting/unfavoriting while advancing updatedAt for sync', async () => {
    const older: RecipeRecord = {
      id: crypto.randomUUID(),
      updatedAt: 1000,
      name: 'Older Soup',
      source: '',
      yield: { min: 2, unit: 'servings' },
      difficulty: 'easy',
      equipment: [],
      rating: 0,
      favorite: false,
      groups: [],
    };
    const newer: RecipeRecord = {
      id: crypto.randomUUID(),
      updatedAt: 2000,
      editedAt: 2000,
      name: 'Newer Pasta',
      source: '',
      yield: { min: 2, unit: 'servings' },
      difficulty: 'medium',
      equipment: [],
      rating: 0,
      favorite: false,
      groups: [],
    };
    await ops.putRecipe(older);
    await ops.putRecipe(newer);
    await loadCookbook();
    expect(cookbook.recipes.map((r) => r.name)).toEqual([
      'Newer Pasta',
      'Older Soup',
    ]);

    // Favoriting legacy recipe preserves editedAt=1000 while advancing updatedAt for LWW sync
    await updateRecipeMeta(older.id, { favorite: true });
    await loadCookbook();
    const afterFav = cookbook.recipes.find((r) => r.id === older.id)!;
    expect(afterFav.favorite).toBe(true);
    expect(afterFav.editedAt).toBe(1000);
    expect(afterFav.updatedAt).toBeGreaterThan(2000);
    expect(cookbook.recipes.map((r) => r.name)).toEqual([
      'Newer Pasta',
      'Older Soup',
    ]);

    // Unfavoriting also keeps editedAt unchanged
    await updateRecipeMeta(older.id, { favorite: false });
    await loadCookbook();
    expect(cookbook.recipes.map((r) => r.name)).toEqual([
      'Newer Pasta',
      'Older Soup',
    ]);

    // Real content edit via saveRecipe advances editedAt and moves it to the top of Recent
    await saveRecipe({ ...afterFav, name: 'Older Soup v2' });
    expect(cookbook.recipes.map((r) => r.name)).toEqual([
      'Older Soup v2',
      'Newer Pasta',
    ]);
  });

  it('records revision history in saveRecipe, preserves rating/favorite, avoids no-op timestamp bumps, and deduplicates concurrent ensureImageUrl', async () => {
    const rec = toRecord(MAC_SEED);
    await saveRecipe(rec, { comment: 'Initial mac' });

    const first = cookbook.recipes.find((r) => r.id === rec.id)!;
    expect(first.history).toHaveLength(1);
    expect(first.history?.[0].comment).toBe('Initial mac');
    const firstUpdatedAt = first.updatedAt;

    // Toggling rating/favorite does NOT add a history entry
    await updateRecipeMeta(rec.id, { rating: 5, favorite: true });
    const afterMeta = cookbook.recipes.find((r) => r.id === rec.id)!;
    expect(afterMeta.history).toHaveLength(1);

    // No-op save (same content, no comment) does NOT bump updatedAt or add duplicate revision
    await saveRecipe({ ...rec, rating: 0, favorite: false });
    const afterNoop = cookbook.recipes.find((r) => r.id === rec.id)!;
    expect(afterNoop.history).toHaveLength(1);
    expect(afterNoop.rating).toBe(5);
    expect(afterNoop.favorite).toBe(true);

    // Real edit with stale rating/favorite still preserves live rating/favorite and advances updatedAt monotonically
    await saveRecipe(
      { ...rec, name: 'Lobster Mac & Cheese Deluxe', rating: 0, favorite: false },
      { comment: 'Added Gruyere crust' },
    );
    const second = cookbook.recipes.find((r) => r.id === rec.id)!;
    expect(second.history).toHaveLength(2);
    expect(second.history?.[0].comment).toBe('Added Gruyere crust');
    expect(second.rating).toBe(5);
    expect(second.favorite).toBe(true);
    expect(second.updatedAt).toBeGreaterThan(firstUpdatedAt);

    // Legacy recipe without history seeds deterministic baseline on first edit
    const legacy = toRecord(DRESSING_SEED);
    await ops.putRecipe(legacy);
    await saveRecipe({ ...legacy, name: 'Dressing v2' });
    const upgraded = cookbook.recipes.find((r) => r.id === legacy.id)!;
    expect(upgraded.history).toHaveLength(2);
    expect(upgraded.history?.[1].snapshot.name).toBe(DRESSING_SEED.name);

    // Concurrent ensureImageUrl calls both resolve to the same blob URL
    await ops.putImage({
      hash: 'concurrent-img',
      blob: new Blob([new Uint8Array([9, 8, 7])], { type: 'image/webp' }),
      mimeType: 'image/webp',
      width: 10,
      height: 10,
      byteLength: 3,
    });
    const [urlA, urlB] = await Promise.all([
      ensureImageUrl('concurrent-img'),
      ensureImageUrl('concurrent-img'),
    ]);
    expect(urlA).toBeTruthy();
    expect(urlB).toBe(urlA);
  });
});
