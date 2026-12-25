import { describe, expect, it } from 'vitest';
import {
  buildMealDishItems,
  buildResolvedRecipeMap,
  collectTargetEntryKeys,
  resolveMealItems,
  setMealEntryExcludedOptionals,
  setMealEntryScale,
  toggleMealEntry,
} from '$lib/state/meal-detail';
import type { LinkedShopItem } from '$lib/grocery';
import type {
  CookSessionRecord,
  MealRecord,
  RecipeGroup,
  RecipeRecord,
} from '$lib/types';

function makeGroup(
  id: string,
  title: string,
  ingName: string,
  procedure: string,
  optional?: boolean,
): RecipeGroup {
  return {
    id,
    title,
    ingredients: [
      {
        id: `${id}-ing`,
        raw: `1 cup ${ingName}`,
        amount: { min: 1 },
        unit: 'cup',
        name: ingName,
        canonicalKey: ingName.toLowerCase(),
        scalable: true,
      },
    ],
    procedure,
    times: { active: { minMinutes: 10 } },
    ...(optional ? { optional: true } : {}),
  };
}

function makeIceCream(): RecipeRecord {
  return {
    id: 'ice-cream',
    updatedAt: 1,
    name: 'Vanilla Ice Cream',
    source: '',
    yield: { min: 4, unit: 'servings' },
    difficulty: 'medium',
    equipment: ['Ice Cream Maker'],
    rating: 5,
    favorite: true,
    groups: [
      makeGroup('g-base', 'Base', 'cream', 'Heat cream.\nChill.'),
      makeGroup('g-opt', 'Sprinkles', 'sprinkles', 'Top with sprinkles.', true),
    ],
    variants: [
      {
        id: 'coffee',
        name: 'Coffee',
        overrides: {
          'g-base': {
            title: 'Coffee Base',
            ingredients: [
              {
                id: 'v-ing',
                raw: '1 cup espresso',
                amount: { min: 1 },
                unit: 'cup',
                name: 'espresso',
                canonicalKey: 'espresso',
                scalable: true,
              },
            ],
            procedure: 'Steep espresso.',
            times: { active: { minMinutes: 15 } },
          },
        },
        skippedGroupIds: [],
        insertedGroups: [
          {
            afterGroupId: 'g-base',
            group: makeGroup(
              'g-chips',
              'Chocolate Chips',
              'chocolate chips',
              'Fold in chips.',
              true,
            ),
          },
        ],
      },
    ],
  };
}

describe('meal-detail state helpers', () => {
  it('resolves base and variant meal items while skipping stale variant IDs', () => {
    const recipe = makeIceCream();
    const recipeMap = new Map([[recipe.id, recipe]]);
    const meal: MealRecord = {
      id: 'm1',
      updatedAt: 1,
      name: 'Dessert Party',
      items: [
        { recipeId: 'ice-cream', scale: 1, addedAt: 1, checkedShopKeys: [] },
        {
          recipeId: 'ice-cream',
          variantId: 'coffee',
          scale: 2,
          addedAt: 2,
          checkedShopKeys: [],
          excludedOptionalGroupIds: ['g-chips'],
        },
        {
          recipeId: 'ice-cream',
          variantId: 'deleted-variant',
          scale: 1,
          addedAt: 3,
          checkedShopKeys: [],
        },
      ],
      checkedShopKeys: [],
    };

    const resolved = resolveMealItems(meal, recipeMap);
    expect(resolved).toHaveLength(2);
    expect(resolved[0].entryKey).toBe('ice-cream');
    expect(resolved[0].resolved.displayName).toBe('Vanilla Ice Cream');
    expect(resolved[1].entryKey).toBe('ice-cream::coffee');
    expect(resolved[1].resolved.displayName).toBe('Vanilla Ice Cream · Coffee');
    // Excluded optional inserted group should not be in activeRecipe.groups
    expect(resolved[1].resolved.activeRecipe.groups.map((g) => g.id)).toEqual([
      'g-base',
      'g-opt',
    ]);

    const resolvedMap = buildResolvedRecipeMap(resolved);
    expect(resolvedMap.get('ice-cream::coffee')?.groups[0].title).toBe(
      'Coffee Base',
    );
  });

  it('builds dish items with independent progress counts per entryKey', () => {
    const recipe = makeIceCream();
    const recipeMap = new Map([[recipe.id, recipe]]);
    const meal: MealRecord = {
      id: 'm1',
      updatedAt: 1,
      name: 'Dessert Party',
      items: [
        { recipeId: 'ice-cream', scale: 1, addedAt: 1 },
        { recipeId: 'ice-cream', variantId: 'coffee', scale: 1, addedAt: 2 },
      ],
      checkedShopKeys: [],
    };
    const resolved = resolveMealItems(meal, recipeMap);
    const sessions: Record<string, CookSessionRecord> = {
      'ice-cream': {
        key: 'meal:m1:ice-cream',
        scale: 1,
        checkedIngredientIds: [],
        checkedGroupIds: ['g-base:0'],
        checkedShopKeys: [],
        updatedAt: 1,
      },
      'ice-cream::coffee': {
        key: 'meal:m1:ice-cream::coffee',
        scale: 1,
        checkedIngredientIds: [],
        checkedGroupIds: ['g-base:0', 'g-chips:0', 'g-opt:0'],
        checkedShopKeys: [],
        updatedAt: 1,
      },
    };

    const dishes = buildMealDishItems(resolved, sessions);
    expect(dishes).toEqual([
      {
        recipeId: 'ice-cream',
        name: 'Vanilla Ice Cream',
        doneSteps: 1,
        totalSteps: 3,
      },
      {
        recipeId: 'ice-cream::coffee',
        name: 'Vanilla Ice Cream · Coffee',
        doneSteps: 3,
        totalSteps: 3,
      },
    ]);
  });

  it('toggles, scales, and updates optional exclusions per entryKey without affecting sibling variants', () => {
    const recipe = makeIceCream();
    const recipeMap = new Map([[recipe.id, recipe]]);
    let meal: MealRecord = {
      id: 'm1',
      updatedAt: 1,
      name: 'Dessert Party',
      items: [
        {
          recipeId: 'ice-cream',
          scale: 1,
          addedAt: 1,
          checkedShopKeys: ['cream'],
        },
      ],
      checkedShopKeys: ['cream'],
    };

    // Add coffee variant alongside base
    meal = toggleMealEntry(meal, 'ice-cream', 'coffee', recipeMap, [recipe]);
    expect(meal.items).toHaveLength(2);
    expect(meal.items[1].variantId).toBe('coffee');

    // Scale coffee only
    meal = setMealEntryScale(meal, 'ice-cream::coffee', 3);
    expect(meal.items[0].scale).toBe(1);
    expect(meal.items[1].scale).toBe(3);

    // Seed checked keys on coffee including optional chips, then exclude chips
    meal.items[1].checkedShopKeys = ['espresso', 'chocolate chips'];
    meal = setMealEntryExcludedOptionals(
      meal,
      'ice-cream::coffee',
      ['g-chips'],
      recipeMap,
    );
    expect(meal.items[1].excludedOptionalGroupIds).toEqual(['g-chips']);
    expect(meal.items[1].checkedShopKeys).toEqual(['espresso']);
    expect(meal.items[0].checkedShopKeys).toEqual(['cream']);

    // Remove base only — coffee survives
    meal = toggleMealEntry(meal, 'ice-cream', undefined, recipeMap, [recipe]);
    expect(meal.items).toHaveLength(1);
    expect(meal.items[0].variantId).toBe('coffee');
  });

  it('collects target entryKeys from LinkedShopItem refs', () => {
    const item = {
      canonicalKey: 'sprinkles',
      checked: false,
      contributorRefs: [
        { kind: 'meal-recipe', mealId: 'm1', entryKey: 'ice-cream' },
        { kind: 'meal-recipe', mealId: 'm1', entryKey: 'ice-cream::coffee' },
      ],
      uncheckedRefs: [
        { kind: 'meal-recipe', mealId: 'm1', entryKey: 'ice-cream::coffee' },
      ],
    } as unknown as LinkedShopItem;

    expect([...collectTargetEntryKeys(item)]).toEqual(['ice-cream::coffee']);
    expect([...collectTargetEntryKeys({ ...item, checked: true })]).toEqual([
      'ice-cream',
      'ice-cream::coffee',
    ]);
  });
});
