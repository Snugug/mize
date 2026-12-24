import { describe, expect, it } from 'vitest';
import {
  applyMealShopReset,
  applyMealShopToggle,
  getMealEntryCheckedKeys,
  getRecipeCanonicalKeys,
  materializeMealCheckedKeys,
  recomputeMealSummaryCheckedKeys,
} from '$lib/grocery';
import { parseIngredientBlock } from '$lib/nlp/ingredients';
import type { MealRecord, RecipeRecord } from '$lib/types';

function makeRecipe(
  id: string,
  name: string,
  ingredientLines: string,
): RecipeRecord {
  return {
    id,
    updatedAt: 1000,
    name,
    source: '',
    yield: { min: 4, unit: 'servings' },
    difficulty: 'easy',
    equipment: [],
    rating: 0,
    favorite: false,
    groups: [
      {
        id: `${id}-g1`,
        ingredients: parseIngredientBlock(ingredientLines),
        procedure: 'Cook.',
        times: {},
      },
    ],
  };
}

describe('grocery per-source meal checkmark model', () => {
  const rPasta = makeRecipe(
    '11111111-1111-4111-8111-111111111111',
    'Garlic Pasta',
    '4 tbsp unsalted butter\n3 cloves garlic',
  );
  const rBread = makeRecipe(
    '22222222-2222-4222-8222-222222222222',
    'Garlic Bread',
    '2 tbsp unsalted butter\n1 baguette',
  );
  const rSalad = makeRecipe(
    '33333333-3333-4333-8333-333333333333',
    'Green Salad',
    '4 cups arugula\n2 tbsp olive oil',
  );
  const recipeMap = new Map<string, RecipeRecord>([
    [rPasta.id, rPasta],
    [rBread.id, rBread],
    [rSalad.id, rSalad],
  ]);

  it('extracts canonical keys and falls back cleanly for legacy meals without entry.checkedShopKeys', () => {
    expect([...getRecipeCanonicalKeys(rPasta)].sort()).toEqual([
      'garlic',
      'unsalted butter',
    ]);

    const legacyMeal: MealRecord = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      updatedAt: 1000,
      name: 'Legacy Dinner',
      items: [
        { recipeId: rPasta.id, scale: 1, addedAt: 1 },
        { recipeId: rSalad.id, scale: 1, addedAt: 2 },
      ],
      checkedShopKeys: ['unsalted butter', 'arugula'],
    };

    expect(
      getMealEntryCheckedKeys(legacyMeal, legacyMeal.items[0], rPasta),
    ).toEqual(['unsalted butter']);
    expect(
      getMealEntryCheckedKeys(legacyMeal, legacyMeal.items[1], rSalad),
    ).toEqual(['arugula']);

    const materialized = materializeMealCheckedKeys(legacyMeal, recipeMap);
    expect(materialized.items[0].checkedShopKeys).toEqual(['unsalted butter']);
    expect(materialized.items[1].checkedShopKeys).toEqual(['arugula']);
  });

  it('toggles only targeted recipes, never pollutes unrelated recipes, and recomputes summary keys', () => {
    const meal: MealRecord = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      updatedAt: 1000,
      name: 'Italian Night',
      items: [
        { recipeId: rPasta.id, scale: 1, addedAt: 1, checkedShopKeys: [] },
        { recipeId: rBread.id, scale: 1, addedAt: 2, checkedShopKeys: [] },
        { recipeId: rSalad.id, scale: 1, addedAt: 3, checkedShopKeys: [] },
      ],
      checkedShopKeys: [],
    };

    // Checking butter while filtered to Pasta only marks Pasta; summary does NOT include butter yet (Bread still needs it)
    const afterPasta = applyMealShopToggle(
      meal,
      'unsalted butter',
      new Set([rPasta.id]),
      true,
      recipeMap,
    );
    expect(afterPasta.items[0].checkedShopKeys).toEqual(['unsalted butter']);
    expect(afterPasta.items[1].checkedShopKeys).toEqual([]);
    expect(afterPasta.items[2].checkedShopKeys).toEqual([]);
    expect(afterPasta.checkedShopKeys).toEqual([]);

    // Checking butter unfiltered marks Pasta & Bread, NEVER Salad (which does not use butter)
    const afterAll = applyMealShopToggle(
      afterPasta,
      'unsalted butter',
      undefined,
      true,
      recipeMap,
    );
    expect(afterAll.items[0].checkedShopKeys).toEqual(['unsalted butter']);
    expect(afterAll.items[1].checkedShopKeys).toEqual(['unsalted butter']);
    expect(afterAll.items[2].checkedShopKeys).toEqual([]);
    expect(afterAll.checkedShopKeys).toEqual(['unsalted butter']);

    // Unchecking butter for Bread only leaves Pasta checked and removes butter from summary
    const afterUncheckBread = applyMealShopToggle(
      afterAll,
      'unsalted butter',
      new Set([rBread.id]),
      false,
      recipeMap,
    );
    expect(afterUncheckBread.items[0].checkedShopKeys).toEqual([
      'unsalted butter',
    ]);
    expect(afterUncheckBread.items[1].checkedShopKeys).toEqual([]);
    expect(afterUncheckBread.checkedShopKeys).toEqual([]);
  });

  it('resets only filtered recipe entries or all entries when unfiltered', () => {
    const meal: MealRecord = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      updatedAt: 1000,
      name: 'Italian Night',
      items: [
        {
          recipeId: rPasta.id,
          scale: 1,
          addedAt: 1,
          checkedShopKeys: ['unsalted butter', 'garlic'],
        },
        {
          recipeId: rBread.id,
          scale: 1,
          addedAt: 2,
          checkedShopKeys: ['unsalted butter', 'baguette'],
        },
      ],
      checkedShopKeys: ['unsalted butter', 'garlic', 'baguette'],
    };

    const resetPastaOnly = applyMealShopReset(
      meal,
      new Set([rPasta.id]),
      recipeMap,
    );
    expect(resetPastaOnly.items[0].checkedShopKeys).toEqual([]);
    expect(resetPastaOnly.items[1].checkedShopKeys).toEqual([
      'unsalted butter',
      'baguette',
    ]);
    expect(resetPastaOnly.checkedShopKeys).toEqual(['baguette']);

    const resetAll = applyMealShopReset(meal, undefined, recipeMap);
    expect(resetAll.items[0].checkedShopKeys).toEqual([]);
    expect(resetAll.items[1].checkedShopKeys).toEqual([]);
    expect(resetAll.checkedShopKeys).toEqual([]);
    expect(recomputeMealSummaryCheckedKeys(resetAll, recipeMap)).toEqual([]);
  });
});
