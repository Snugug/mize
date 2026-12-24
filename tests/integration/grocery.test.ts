import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/db/client', async () => ({
  database: await import('$lib/db/operations'),
}));

import { resetDatabase } from '$lib/db/idb';
import * as ops from '$lib/db/operations';
import {
  buildGlobalContributions,
  buildLinkedShopItems,
  EMPTY_GROCERY_LIST,
  EXTRA_FILTER_ID,
} from '$lib/grocery';
import { parseIngredientBlock } from '$lib/nlp/ingredients';
import {
  cookbook,
  createMealWithRecipe,
  loadCookbook,
  removeMeal,
  removeRecipe,
  saveMeal,
  saveRecipe,
  toggleRecipeInMeal,
} from '$lib/state/cookbook.svelte';
import {
  addExtraGroceryIngredients,
  addRecipeToGroceryList,
  clearGlobalGroceryList,
  getRecipeShopCheckedKeys,
  mirrorRecipeSession,
  readRecipeSession,
  removeRecipeFromGroceryList,
  resetGlobalGroceryChecks,
  resetRecipeShopKeys,
  setGroceryRecipeScale,
  setMealIncludedInGroceryList,
  toggleLinkedShopItem,
  toggleRecipeShopKey,
  writeRecipeSession,
} from '$lib/state/grocery.svelte';
import type { RecipeRecord } from '$lib/types';

function makeRecipe(name: string, lines: string): RecipeRecord {
  return {
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    name,
    source: '',
    yield: { min: 4, unit: 'servings' },
    difficulty: 'easy',
    equipment: [],
    rating: 0,
    favorite: false,
    groups: [
      {
        id: crypto.randomUUID(),
        ingredients: parseIngredientBlock(lines),
        procedure: 'Cook.',
        times: {},
      },
    ],
  };
}

beforeEach(async () => {
  await resetDatabase();
  cookbook.recipes = [];
  cookbook.meals = [];
  cookbook.draftKeys = [];
  cookbook.grocery = structuredClone(EMPTY_GROCERY_LIST);
  cookbook.ready = false;
  await loadCookbook();
});

describe('global grocery list store, parsed extra ingredients, and linked checkmarks', () => {
  it('seeds from session, supports concurrent adds, mirrors scale, preserves cook progress on remove, and guards pre-load writes', async () => {
    const pasta = makeRecipe('Pasta', '4 tbsp unsalted butter\n1 lb pasta');
    const soup = makeRecipe('Soup', '2 cups broth\n1 carrot');
    await saveRecipe(pasta);
    await saveRecipe(soup);

    await ops.putSession({
      key: `recipe:${pasta.id}`,
      scale: 2,
      checkedIngredientIds: ['ing-1'],
      checkedGroupIds: ['g-1:0'],
      checkedShopKeys: ['unsalted butter', 'removed-ingredient'],
      updatedAt: 1000,
    });

    await Promise.all([
      addRecipeToGroceryList(pasta.id),
      addRecipeToGroceryList(soup.id),
    ]);

    expect(cookbook.grocery.recipes).toHaveLength(2);
    const pastaEntry = cookbook.grocery.recipes.find(
      (r) => r.recipeId === pasta.id,
    )!;
    expect(pastaEntry.scale).toBe(2);
    expect(pastaEntry.checkedShopKeys).toEqual(['unsalted butter']);

    await setGroceryRecipeScale(pasta.id, 3);
    const afterScale = await readRecipeSession(pasta.id);
    expect(afterScale?.scale).toBe(3);
    expect(afterScale?.checkedIngredientIds).toEqual(['ing-1']);

    await removeRecipeFromGroceryList(pasta.id);
    const afterRemove = await readRecipeSession(pasta.id);
    expect(afterRemove?.scale).toBe(3);
    expect(afterRemove?.checkedShopKeys).toEqual(['unsalted butter']);
    expect(afterRemove?.checkedIngredientIds).toEqual(['ing-1']);

    await Promise.all([
      writeRecipeSession({
        key: `recipe:${pasta.id}`,
        scale: 3,
        checkedIngredientIds: ['ing-1', 'ing-2'],
        checkedGroupIds: ['g-1:0'],
        checkedShopKeys: ['unsalted butter'],
        updatedAt: Date.now(),
      }),
      mirrorRecipeSession(pasta.id, { checkedShopKeys: [] }),
    ]);
    const afterQueue = await readRecipeSession(pasta.id);
    expect(afterQueue?.checkedIngredientIds).toEqual(['ing-1', 'ing-2']);
    expect(afterQueue?.checkedShopKeys).toEqual([]);

    // Pre-load write guard: cold boot state does not wipe persisted soup entry
    cookbook.ready = false;
    cookbook.grocery = structuredClone(EMPTY_GROCERY_LIST);
    await addExtraGroceryIngredients('Paper towels\n2 tbsp unsalted butter');
    expect(cookbook.grocery.recipes.map((r) => r.recipeId)).toEqual([soup.id]);
    expect(cookbook.grocery.extraIngredients?.map((i) => i.raw)).toEqual([
      'Paper towels',
      '2 tbsp unsalted butter',
    ]);
  });

  it('appends parsed extra ingredients, merges them with recipes, preserves unrelated checks, and unchecks re-added keys', async () => {
    const pasta = makeRecipe('Pasta', '4 tbsp unsalted butter\n1 lb pasta');
    await saveRecipe(pasta);
    await addRecipeToGroceryList(pasta.id, 1);

    await addExtraGroceryIngredients('2 tbsp unsalted butter\nPaper towels');
    const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
    const items = buildLinkedShopItems(
      buildGlobalContributions(cookbook.meals, cookbook.grocery, recipeMap),
    );
    const butter = items.find((i) => i.canonicalKey === 'unsalted butter')!;
    expect(butter.amountSummary).toBe('6 tbsp');
    expect(butter.sources).toEqual(['Pasta', 'Added']);

    // Check aggregated butter & paper towels
    await toggleLinkedShopItem(butter);
    await toggleLinkedShopItem(
      items.find((i) => i.canonicalKey === 'paper towel')!,
    );
    expect(cookbook.grocery.extraCheckedShopKeys).toEqual([
      'unsalted butter',
      'paper towel',
    ]);
    expect(
      cookbook.grocery.recipes.find((r) => r.recipeId === pasta.id)
        ?.checkedShopKeys,
    ).toEqual(['unsalted butter']);

    // Appending a second batch preserves prior items & paper towel check, unchecks re-added butter, and adds milk
    await addExtraGroceryIngredients('2 tbsp unsalted butter\n1 gallon milk');
    expect(cookbook.grocery.extraCheckedShopKeys).toEqual(['paper towel']);
    expect(cookbook.grocery.extraIngredients?.map((i) => i.canonicalKey)).toEqual(
      ['unsalted butter', 'paper towel', 'unsalted butter', 'milk'],
    );

    const afterAppend = buildLinkedShopItems(
      buildGlobalContributions(cookbook.meals, cookbook.grocery, recipeMap),
    );
    const butterAfter = afterAppend.find(
      (i) => i.canonicalKey === 'unsalted butter',
    )!;
    // Pasta (4 tbsp) stays checked, Added (2 + 2 = 4 tbsp = 1/4 cup) is now unchecked
    expect(butterAfter.partial).toBe(true);
    expect(butterAfter.amountSummary).toBe('¼ cup');

    // Blank submission is a no-op
    const updatedAtBefore = cookbook.grocery.updatedAt;
    await addExtraGroceryIngredients('   \n  ');
    expect(cookbook.grocery.updatedAt).toBe(updatedAtBefore);
  });

  it('uses monotonic updatedAt and auto-updates global list when recipes are added to an included meal', async () => {
    const pasta = makeRecipe('Pasta', '2 tbsp unsalted butter\n1 lb pasta');
    const bread = makeRecipe('Bread', '4 tbsp unsalted butter\n1 baguette');
    await saveRecipe(pasta);
    await saveRecipe(bread);

    const futureTs = Date.now() + 60_000;
    const meal = await createMealWithRecipe('Dinner', pasta.id, 1);
    await saveMeal({ ...meal, updatedAt: futureTs });

    await setMealIncludedInGroceryList(meal.id, true);
    const includedMeal = cookbook.meals.find((m) => m.id === meal.id)!;
    expect(includedMeal.includeInGroceryList).toBe(true);
    expect(includedMeal.updatedAt).toBeGreaterThan(futureTs);

    const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
    const itemsBefore = buildLinkedShopItems(
      buildGlobalContributions(cookbook.meals, cookbook.grocery, recipeMap),
    );
    await toggleLinkedShopItem(
      itemsBefore.find((i) => i.canonicalKey === 'unsalted butter')!,
    );
    expect(
      cookbook.meals.find((m) => m.id === meal.id)!.checkedShopKeys,
    ).toEqual(['unsalted butter']);

    await toggleRecipeInMeal(meal.id, bread.id, 1);
    const updatedMeal = cookbook.meals.find((m) => m.id === meal.id)!;
    expect(updatedMeal.checkedShopKeys).toEqual([]);

    const itemsAfter = buildLinkedShopItems(
      buildGlobalContributions(cookbook.meals, cookbook.grocery, recipeMap),
    );
    const butterAfter = itemsAfter.find(
      (i) => i.canonicalKey === 'unsalted butter',
    )!;
    expect(butterAfter.checked).toBe(false);
    expect(butterAfter.partial).toBe(true);
    expect(butterAfter.amountSummary).toBe('¼ cup');
    expect(butterAfter.checkedSources).toEqual(['Pasta (Dinner)']);

    // Adding Pasta standalone while already in included Dinner starts unchecked
    await addRecipeToGroceryList(pasta.id);
    const standalonePasta = cookbook.grocery.recipes.find(
      (r) => r.recipeId === pasta.id,
    )!;
    expect(standalonePasta.checkedShopKeys).toEqual([]);
  });

  it('links Recipe Shop without polluting standalone session for meal-only recipes', async () => {
    const pasta = makeRecipe('Pasta', '2 tbsp unsalted butter\n1 lb pasta');
    const salad = makeRecipe('Salad', '4 cups arugula');
    await saveRecipe(pasta);
    await saveRecipe(salad);

    const meal = await createMealWithRecipe('Dinner', pasta.id, 1);
    await toggleRecipeInMeal(meal.id, salad.id, 1);
    await setMealIncludedInGroceryList(meal.id, true);

    expect(getRecipeShopCheckedKeys(pasta.id, []).linked).toBe(true);
    await toggleRecipeShopKey(pasta.id, 'unsalted butter', 1);
    expect(getRecipeShopCheckedKeys(pasta.id, []).checkedKeys).toEqual([
      'unsalted butter',
    ]);
    expect(await readRecipeSession(pasta.id)).toBeUndefined();

    await resetRecipeShopKeys(pasta.id, 1);
    expect(getRecipeShopCheckedKeys(pasta.id, []).checkedKeys).toEqual([]);
  });

  it('scopes resetGlobalGroceryChecks by meal/recipe filters and clears everything via clearGlobalGroceryList', async () => {
    const pasta = makeRecipe('Pasta', '2 tbsp unsalted butter');
    const soup = makeRecipe('Soup', '2 cups broth');
    await saveRecipe(pasta);
    await saveRecipe(soup);

    const meal = await createMealWithRecipe('Dinner', pasta.id, 1);
    await setMealIncludedInGroceryList(meal.id, true);
    await addRecipeToGroceryList(soup.id, 2, ['broth']);
    await addExtraGroceryIngredients('Sponges');

    const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
    const allItems = buildLinkedShopItems(
      buildGlobalContributions(cookbook.meals, cookbook.grocery, recipeMap),
    );
    await toggleLinkedShopItem(
      allItems.find((i) => i.canonicalKey === 'unsalted butter')!,
    );
    await toggleLinkedShopItem(
      allItems.find((i) => i.canonicalKey === 'sponge')!,
    );

    const mealUpdatedAtBefore = cookbook.meals.find(
      (m) => m.id === meal.id,
    )!.updatedAt;

    // Reset filtered to Added only -> clears ONLY extraCheckedShopKeys, leaves meals & standalone untouched
    await resetGlobalGroceryChecks({ recipeIds: [EXTRA_FILTER_ID] });
    expect(cookbook.grocery.extraCheckedShopKeys).toEqual([]);
    expect(
      cookbook.grocery.recipes.find((r) => r.recipeId === soup.id)
        ?.checkedShopKeys,
    ).toEqual(['broth']);
    expect(cookbook.meals.find((m) => m.id === meal.id)!.updatedAt).toBe(
      mealUpdatedAtBefore,
    );

    // Reset filtered to Meal Dinner only -> clears Dinner, leaves standalone Soup untouched
    await resetGlobalGroceryChecks({ mealIds: [meal.id] });
    expect(
      cookbook.meals.find((m) => m.id === meal.id)!.items[0].checkedShopKeys,
    ).toEqual([]);
    expect(
      cookbook.grocery.recipes.find((r) => r.recipeId === soup.id)
        ?.checkedShopKeys,
    ).toEqual(['broth']);

    // Clear list un-includes meals, clears extra items, and removes standalone recipes (mirroring Soup's scale+checks back)
    await clearGlobalGroceryList();
    expect(cookbook.meals.find((m) => m.id === meal.id)!.includeInGroceryList).toBe(
      false,
    );
    expect(cookbook.grocery.recipes).toEqual([]);
    expect(cookbook.grocery.extraIngredients).toEqual([]);
    expect(cookbook.grocery.extraCheckedShopKeys).toEqual([]);
    const soupSession = await readRecipeSession(soup.id);
    expect(soupSession?.scale).toBe(2);
    expect(soupSession?.checkedShopKeys).toEqual(['broth']);

    await removeRecipe(soup.id);
    await removeMeal(meal.id);
    await loadCookbook();
    expect(cookbook.grocery.recipes).toEqual([]);
  });
});
