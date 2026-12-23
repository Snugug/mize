import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/db/client', async () => ({
  database: await import('$lib/db/operations'),
}));

import { resetDatabase } from '$lib/db/idb';
import * as ops from '$lib/db/operations';
import {
  aggregateIngredients,
  formatTotalTime,
  importRecipeText,
  scaleYield,
  sumRecipeTimes,
} from '$lib/nlp';
import {
  cookbook,
  createMeal,
  createMealWithRecipe,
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

const DRESSING_MD = `# Brown Butter, Sage, and Wild Mushroom Dressing
Yield: 6-8 portions

| Ingredient | Amount | Procedure |
| --- | --- | --- |
| Mushroom stock | 4 cups | Simmer stock and dried mushrooms for 15 minutes. |
| Dried shiitake mushrooms | 5 | |
| Unsalted butter | 2 tbsp | Sauté onion until translucent (about 4 minutes). |
| Large yellow onion, finely chopped | 1 | |
| Unsalted butter | 4 tbsp | Melt butter and swirl for 5 minutes until nutty brown. Bake for 50-60 minutes, then let cool for 10 minutes. |
| Mixed wild mushrooms, sliced | 700g | |
`;

const MAC_MD = `# Lobster Mac & Cheese
Yield: 4 portions

| Ingredient | Amount | Procedure |
| --- | --- | --- |
| Live Maine lobster | 2 | Boil lobsters for 8 minutes. |
| Unsalted butter, melted | 2 tbsp | Toss breadcrumbs with butter and bake for 15-20 minutes. |
| Shredded Gruyère cheese | 4 cups | |
`;

function toRecord(markdown: string): RecipeRecord {
  const parsed = importRecipeText(markdown);
  return {
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    name: parsed.name,
    source: parsed.source,
    yield: parsed.yield,
    difficulty: parsed.difficulty,
    equipment: parsed.equipment,
    rating: 0,
    favorite: false,
    groups: parsed.groups,
  };
}

beforeEach(async () => {
  await resetDatabase();
  cookbook.recipes = [];
  cookbook.meals = [];
  cookbook.draftKeys = [];
  cookbook.ready = false;
  await loadCookbook();
});

describe('cookbook CRUD and meal workflows (fake-indexeddb)', () => {
  it('saves imported recipes, updates rating/favorite, scales, aggregates, and deletes', async () => {
    const dressing = toRecord(DRESSING_MD);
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
    const dressing = toRecord(DRESSING_MD);
    const mac = toRecord(MAC_MD);
    await saveRecipe(dressing);
    await saveRecipe(mac);

    const dinner = await createMealWithRecipe('Dinner', dressing.id, 2);
    const brunch = await createMeal('Brunch');
    expect(cookbook.meals.map((m) => m.name)).toEqual(['Brunch', 'Dinner']);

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
    const dressing = toRecord(DRESSING_MD);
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
});
