import { describe, expect, it } from 'vitest';
import {
  buildGlobalContributions,
  buildLinkedShopItems,
  buildMealContributions,
  buildMealFilterOptions,
  buildRecipeFilterOptions,
  EXTRA_FILTER_ID,
  filterContributions,
  filterShopItemsByQuery,
} from '$lib/grocery';
import { parseIngredientBlock } from '$lib/nlp/ingredients';
import type { GroceryListRecord, MealRecord, RecipeRecord } from '$lib/types';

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

describe('grocery partial-check aggregation, extra ingredients, and meal/recipe filtering', () => {
  const rSauce = makeRecipe(
    '11111111-1111-4111-8111-111111111111',
    'Sauce',
    '1 cup unsalted butter\n2 tbsp unsalted butter or 3 tbsp olive oil',
  );
  const rPasta = makeRecipe(
    '22222222-2222-4222-8222-222222222222',
    'Pasta',
    '2 cups unsalted butter\n1 lb rigatoni\n2 tbsp unsalted butter or 3 tbsp olive oil',
  );
  const recipeMap = new Map<string, RecipeRecord>([
    [rSauce.id, rSauce],
    [rPasta.id, rPasta],
  ]);

  const mealA: MealRecord = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    updatedAt: 1000,
    name: 'Meal A',
    includeInGroceryList: true,
    items: [
      {
        recipeId: rSauce.id,
        scale: 1,
        addedAt: 1,
        checkedShopKeys: ['unsalted butter'],
      },
    ],
    checkedShopKeys: ['unsalted butter'],
  };

  const mealB: MealRecord = {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    updatedAt: 1000,
    name: 'Meal B',
    includeInGroceryList: true,
    items: [
      {
        recipeId: rPasta.id,
        scale: 1,
        addedAt: 2,
        checkedShopKeys: [],
      },
    ],
    checkedShopKeys: [],
  };

  const mealExcluded: MealRecord = {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    updatedAt: 1000,
    name: 'Excluded Meal',
    includeInGroceryList: false,
    items: [{ recipeId: rPasta.id, scale: 5, addedAt: 3, checkedShopKeys: [] }],
    checkedShopKeys: [],
  };

  const emptyGrocery: GroceryListRecord = {
    id: 'global',
    updatedAt: 0,
    recipes: [],
    extraIngredients: [],
    extraCheckedShopKeys: [],
    manualItems: [],
  };

  it('displays only remaining quantity and checkedSources on partial checks while keeping stable row order', () => {
    const contributions = buildGlobalContributions(
      [mealA, mealB, mealExcluded],
      emptyGrocery,
      recipeMap,
    );
    const items = buildLinkedShopItems(contributions);

    const butter = items.find((i) => i.canonicalKey === 'unsalted butter')!;
    expect(butter.checked).toBe(false);
    expect(butter.partial).toBe(true);
    expect(butter.amountSummary).toBe('2 cups');
    expect(butter.sources).toEqual(['Pasta (Meal B)']);
    expect(butter.checkedSources).toEqual(['Sauce (Meal A)']);
    expect(butter.contributorRefs).toHaveLength(2);
    expect(butter.uncheckedRefs).toEqual([
      { kind: 'meal-recipe', mealId: mealB.id, recipeId: rPasta.id },
    ]);

    const mealBChecked: MealRecord = {
      ...mealB,
      items: [{ ...mealB.items[0], checkedShopKeys: ['unsalted butter'] }],
    };
    const allCheckedItems = buildLinkedShopItems(
      buildGlobalContributions([mealA, mealBChecked], emptyGrocery, recipeMap),
    );
    expect(allCheckedItems.map((i) => i.canonicalKey)).toEqual(
      items.map((i) => i.canonicalKey),
    );
    const butterDone = allCheckedItems.find(
      (i) => i.canonicalKey === 'unsalted butter',
    )!;
    expect(butterDone.checked).toBe(true);
    expect(butterDone.partial).toBe(false);
    expect(butterDone.amountSummary).toBe('3 cups');
    expect(butterDone.checkedSources).toEqual([]);
  });

  it('recalculates remaining alternatives cleanly on partially checked either/or ingredients', () => {
    const choiceKey = rSauce.groups[0].ingredients[1].canonicalKey;
    const mealAChoiceChecked: MealRecord = {
      ...mealA,
      items: [{ ...mealA.items[0], checkedShopKeys: [choiceKey] }],
    };
    const items = buildLinkedShopItems(
      buildGlobalContributions([mealAChoiceChecked, mealB], emptyGrocery, recipeMap),
    );
    const choice = items.find((i) => i.canonicalKey === choiceKey)!;
    expect(choice.partial).toBe(true);
    expect(choice.checked).toBe(false);
    expect(choice.displayName).toBe('2 tbsp unsalted butter or 3 tbsp olive oil');
    expect(choice.checkedSources).toEqual(['Sauce (Meal A)']);
  });

  it('aggregates parsed extra ingredients alongside recipes/meals and filters by meal and recipe', () => {
    const grocery: GroceryListRecord = {
      id: 'global',
      updatedAt: 2000,
      recipes: [
        {
          recipeId: rPasta.id,
          scale: 1,
          addedAt: 10,
          checkedShopKeys: [],
        },
      ],
      extraIngredients: parseIngredientBlock('4 tbsp unsalted butter\nPaper towels'),
      extraCheckedShopKeys: [],
      manualItems: [],
    };

    const mealDoublePasta: MealRecord = {
      ...mealB,
      items: [{ recipeId: rPasta.id, scale: 2, addedAt: 2, checkedShopKeys: [] }],
    };

    const contribs = buildGlobalContributions(
      [mealA, mealDoublePasta],
      grocery,
      recipeMap,
    );

    expect(buildMealFilterOptions(contribs)).toEqual([
      { value: mealA.id, label: 'Meal A' },
      { value: mealB.id, label: 'Meal B' },
    ]);

    expect(buildRecipeFilterOptions(contribs)).toEqual([
      { value: rPasta.id, label: 'Pasta' },
      { value: rSauce.id, label: 'Sauce' },
      { value: EXTRA_FILTER_ID, label: 'Added' },
    ]);

    // Unfiltered butter sums Meal B (4 cups) + standalone Pasta (2 cups) + Added (4 tbsp = 1/4 cup) = 6¼ cups (Meal A 1 cup already checked)
    const unfiltered = buildLinkedShopItems(contribs);
    const butter = unfiltered.find((i) => i.canonicalKey === 'unsalted butter')!;
    expect(butter.amountSummary).toBe('6¼ cups');
    expect(butter.sources).toEqual(['Pasta (Meal B)', 'Pasta', 'Added']);
    expect(butter.checkedSources).toEqual(['Sauce (Meal A)']);
    expect(unfiltered.some((i) => i.canonicalKey === 'paper towel')).toBe(true);

    // Filter by Meal B only -> 4 cups butter (excludes standalone Pasta and Added)
    const mealBOnly = buildLinkedShopItems(
      filterContributions(contribs, { mealIds: [mealB.id] }),
    );
    expect(
      mealBOnly.find((i) => i.canonicalKey === 'unsalted butter')?.amountSummary,
    ).toBe('4 cups');
    expect(mealBOnly.some((i) => i.canonicalKey === 'paper towel')).toBe(false);

    // Filter by Added only -> 1/4 cup butter + Paper towels
    const extraOnly = buildLinkedShopItems(
      filterContributions(contribs, { recipeIds: [EXTRA_FILTER_ID] }),
    );
    expect(
      extraOnly.find((i) => i.canonicalKey === 'unsalted butter')?.amountSummary,
    ).toBe('¼ cup');
    expect(extraOnly.some((i) => i.canonicalKey === 'paper towel')).toBe(true);

    // Faceted intersection: Meal A + Pasta -> 0 matches
    expect(
      filterContributions(contribs, {
        mealIds: [mealA.id],
        recipeIds: [rPasta.id],
      }),
    ).toHaveLength(0);

    // Meal-local contributions use recipe name directly as sourceLabel
    const mealContribs = buildMealContributions(mealDoublePasta, recipeMap);
    expect(mealContribs[0].sourceLabel).toBe('Pasta');

    // Alphabetical sorting (including choice ingredients by first alternative display name) & text search
    expect(unfiltered.map((i) => i.alternatives?.[0]?.displayName ?? i.displayName)).toEqual([
      'Paper towels',
      'rigatoni',
      'unsalted butter',
      'unsalted butter',
    ]);
    expect(filterShopItemsByQuery(unfiltered, 'towel').map((i) => i.displayName)).toEqual([
      'Paper towels',
    ]);
    expect(filterShopItemsByQuery(unfiltered, 'olive oil')).toHaveLength(1);
    expect(filterShopItemsByQuery(unfiltered, 'meal a')).toHaveLength(0);

    // Works on plain AggregatedIngredient lists too (e.g. Recipe Shop view)
    const plainItems = unfiltered.map(
      ({
        canonicalKey,
        displayName,
        segments,
        amountSummary,
        notes,
        sources,
        alternatives,
      }) => ({
        canonicalKey,
        displayName,
        segments,
        amountSummary,
        notes,
        sources,
        alternatives,
      }),
    );
    expect(filterShopItemsByQuery(plainItems, 'rigatoni')).toHaveLength(1);
  });
});
