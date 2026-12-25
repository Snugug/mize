import { describe, expect, it } from 'vitest';
import {
  applyMealShopReset,
  applyMealShopToggle,
  buildGlobalContributions,
  buildLinkedShopItems,
  buildMealContributions,
  buildRecipeFilterOptions,
  filterContributions,
  resolveEntryActiveRecipe,
} from '$lib/grocery';
import { parseIngredientBlock } from '$lib/nlp/ingredients';
import { recipeEntryKey } from '$lib/recipe/variants';
import { pruneRecipeReferences } from '$lib/state/cookbook-prune';
import type { GroceryListRecord, MealRecord, RecipeRecord } from '$lib/types';

function makeIceCream(): RecipeRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    updatedAt: 1000,
    name: 'Vanilla Ice Cream',
    source: '',
    yield: { min: 1, unit: 'quart' },
    difficulty: 'medium',
    equipment: ['Ice Cream Maker'],
    rating: 5,
    favorite: true,
    groups: [
      {
        id: 'g-base',
        title: 'Base Custard',
        ingredients: parseIngredientBlock(
          '2 cups heavy cream\n1 cup whole milk\n1 vanilla bean',
        ),
        procedure: 'Steep and chill.',
        times: {},
      },
      {
        id: 'g-glaze',
        title: 'Optional Fudge Swirl',
        optional: true,
        ingredients: parseIngredientBlock('1/2 cup cocoa powder'),
        procedure: 'Swirl in.',
        times: {},
      },
    ],
    variants: [
      {
        id: 'v-coffee',
        name: 'Coffee',
        overrides: {
          'g-base': {
            title: 'Coffee Custard',
            ingredients: parseIngredientBlock(
              '2 cups heavy cream\n1 cup whole milk\n1/2 cup coffee beans',
            ),
            procedure: 'Steep coffee beans.',
            times: {},
          },
        },
        skippedGroupIds: ['g-glaze'],
        insertedGroups: [
          {
            afterGroupId: 'g-base',
            group: {
              id: 'ins-chips',
              title: 'Chocolate Chip Fold',
              optional: true,
              ingredients: parseIngredientBlock('1 cup chocolate chips'),
              procedure: 'Fold chips in.',
              times: {},
            },
          },
        ],
      },
    ],
  };
}

describe('grocery variant & optional-step aggregation and model', () => {
  const iceCream = makeIceCream();
  const recipeMap = new Map<string, RecipeRecord>([[iceCream.id, iceCream]]);
  const baseKey = recipeEntryKey(iceCream.id);
  const coffeeKey = recipeEntryKey(iceCream.id, 'v-coffee');

  it('aggregates base and variant separately in meals & global grocery, skips stale variants, and excludes optional steps', () => {
    const meal: MealRecord = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      updatedAt: 1000,
      name: 'Dessert Bar',
      includeInGroceryList: true,
      items: [
        {
          recipeId: iceCream.id,
          scale: 1,
          addedAt: 1,
          checkedShopKeys: [],
          excludedOptionalGroupIds: ['g-glaze'],
        },
        {
          recipeId: iceCream.id,
          variantId: 'v-coffee',
          scale: 1,
          addedAt: 2,
          checkedShopKeys: [],
        },
        // Stale deleted variant must be skipped rather than aliased onto base
        {
          recipeId: iceCream.id,
          variantId: 'v-deleted',
          scale: 3,
          addedAt: 3,
          checkedShopKeys: [],
        },
      ],
      checkedShopKeys: [],
    };

    expect(
      resolveEntryActiveRecipe(
        { recipeId: iceCream.id, variantId: 'v-deleted' },
        recipeMap,
      ),
    ).toBeUndefined();

    const mealContribs = buildMealContributions(meal, recipeMap);
    expect(mealContribs).toHaveLength(2);
    expect(mealContribs.map((c) => c.sourceLabel)).toEqual([
      'Vanilla Ice Cream',
      'Vanilla Ice Cream · Coffee',
    ]);
    expect(mealContribs.map((c) => c.entryKey)).toEqual([baseKey, coffeeKey]);

    const items = buildLinkedShopItems(mealContribs);
    // Heavy cream summed across base (2 cups) + Coffee (2 cups) = 4 cups (NOT 10 cups from stale v-deleted!)
    expect(items.find((i) => i.canonicalKey === 'heavy cream')?.amountSummary).toBe(
      '4 cups',
    );
    // Excluded optional cocoa powder must be absent
    expect(items.some((i) => i.canonicalKey === 'cocoa powder')).toBe(false);
    // Variant-only coffee beans & optional inserted chocolate chips included
    expect(items.some((i) => i.canonicalKey === 'coffee bean')).toBe(true);
    expect(items.some((i) => i.canonicalKey === 'chocolate chip')).toBe(true);

    // Filter options distinguish base vs variant by entryKey
    expect(buildRecipeFilterOptions(mealContribs)).toEqual([
      { value: baseKey, label: 'Vanilla Ice Cream' },
      { value: coffeeKey, label: 'Vanilla Ice Cream · Coffee' },
    ]);

    const onlyCoffee = buildLinkedShopItems(
      filterContributions(mealContribs, { recipeIds: [coffeeKey] }),
    );
    expect(onlyCoffee.some((i) => i.canonicalKey === 'vanilla bean')).toBe(false);
    expect(onlyCoffee.some((i) => i.canonicalKey === 'coffee bean')).toBe(true);
    expect(
      onlyCoffee.find((i) => i.canonicalKey === 'heavy cream')?.amountSummary,
    ).toBe('2 cups');

    // Global contributions also resolve variants & skip stale entries
    const grocery: GroceryListRecord = {
      id: 'global',
      updatedAt: 2000,
      recipes: [
        {
          recipeId: iceCream.id,
          variantId: 'v-coffee',
          scale: 1,
          addedAt: 10,
          checkedShopKeys: ['chocolate chip'],
          excludedOptionalGroupIds: ['ins-chips'],
        },
        {
          recipeId: iceCream.id,
          variantId: 'v-stale',
          scale: 1,
          addedAt: 11,
          checkedShopKeys: [],
        },
      ],
      manualItems: [],
    };
    const globalContribs = buildGlobalContributions([], grocery, recipeMap);
    expect(globalContribs).toHaveLength(1);
    expect(globalContribs[0].ref).toEqual({
      kind: 'standalone-recipe',
      entryKey: coffeeKey,
    });
    // ins-chips excluded on standalone Coffee
    expect(
      globalContribs[0].ingredients.some((i) => i.canonicalKey === 'chocolate chip'),
    ).toBe(false);
  });

  it('toggles and resets variant-only ingredients via entryKey without cross-contaminating base', () => {
    const meal: MealRecord = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      updatedAt: 1000,
      name: 'Dessert Bar',
      items: [
        { recipeId: iceCream.id, scale: 1, addedAt: 1, checkedShopKeys: [] },
        {
          recipeId: iceCream.id,
          variantId: 'v-coffee',
          scale: 1,
          addedAt: 2,
          checkedShopKeys: [],
        },
      ],
      checkedShopKeys: [],
    };

    // Check variant-only chocolate chip & shared heavy cream ONLY for Coffee
    let next = applyMealShopToggle(
      meal,
      'chocolate chip',
      new Set([coffeeKey]),
      true,
      recipeMap,
    );
    next = applyMealShopToggle(
      next,
      'heavy cream',
      new Set([coffeeKey]),
      true,
      recipeMap,
    );
    expect(next.items[0].checkedShopKeys).toEqual([]);
    expect(next.items[1].checkedShopKeys).toEqual([
      'chocolate chip',
      'heavy cream',
    ]);
    // Summary includes chocolate chip (only Coffee needs it), not heavy cream (base still needs it)
    expect(next.checkedShopKeys).toEqual(['chocolate chip']);

    // Resetting base only leaves Coffee intact
    const resetBase = applyMealShopReset(next, new Set([baseKey]), recipeMap);
    expect(resetBase.items[1].checkedShopKeys).toEqual([
      'chocolate chip',
      'heavy cream',
    ]);
  });

  it('pruneRecipeReferences removes deleted variants and sanitizes surviving optional exclusions, checkmarks, and meal plan overrides', () => {
    const updatedIceCream: RecipeRecord = {
      ...iceCream,
      groups: [
        iceCream.groups[0],
        // g-glaze is no longer optional and no longer has cocoa powder
        {
          id: 'g-glaze',
          title: 'Required Glaze',
          ingredients: parseIngredientBlock('2 tbsp sugar'),
          procedure: 'Glaze.',
          times: {},
        },
      ],
      // v-coffee deleted!
      variants: undefined,
    };

    const meal: MealRecord = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      updatedAt: 1000,
      name: 'Dessert Bar',
      items: [
        {
          recipeId: iceCream.id,
          scale: 1,
          addedAt: 1,
          checkedShopKeys: ['heavy cream', 'cocoa powder'],
          excludedOptionalGroupIds: ['g-glaze'],
        },
        {
          recipeId: iceCream.id,
          variantId: 'v-coffee',
          scale: 1,
          addedAt: 2,
          checkedShopKeys: ['coffee bean'],
        },
      ],
      checkedShopKeys: ['cocoa powder', 'coffee bean'],
      plan: {
        overrides: {
          [`${baseKey}:g-base`]: { dayOffset: -1 },
          [`${coffeeKey}:ins-chips`]: { dayOffset: -1 },
        },
      },
    };

    const grocery: GroceryListRecord = {
      id: 'global',
      updatedAt: 2000,
      recipes: [
        {
          recipeId: iceCream.id,
          scale: 1,
          addedAt: 1,
          checkedShopKeys: ['heavy cream', 'cocoa powder'],
          excludedOptionalGroupIds: ['g-glaze'],
        },
        {
          recipeId: iceCream.id,
          variantId: 'v-coffee',
          scale: 1,
          addedAt: 2,
          checkedShopKeys: ['coffee bean'],
        },
      ],
      manualItems: [],
    };

    const { updatedMeals, updatedGrocery } = pruneRecipeReferences(
      updatedIceCream,
      [meal],
      grocery,
      [updatedIceCream],
    );

    expect(updatedMeals).toHaveLength(1);
    expect(updatedMeals[0].items).toHaveLength(1);
    expect(updatedMeals[0].items[0].variantId).toBeUndefined();
    expect(updatedMeals[0].items[0].excludedOptionalGroupIds).toBeUndefined();
    expect(updatedMeals[0].items[0].checkedShopKeys).toEqual(['heavy cream']);
    expect(updatedMeals[0].checkedShopKeys).toEqual(['heavy cream']);
    expect(Object.keys(updatedMeals[0].plan?.overrides ?? {})).toEqual([
      `${baseKey}:g-base`,
    ]);

    expect(updatedGrocery).toBeDefined();
    expect(updatedGrocery!.recipes).toHaveLength(1);
    expect(updatedGrocery!.recipes[0].variantId).toBeUndefined();
    expect(updatedGrocery!.recipes[0].excludedOptionalGroupIds).toBeUndefined();
    expect(updatedGrocery!.recipes[0].checkedShopKeys).toEqual(['heavy cream']);
  });
});
