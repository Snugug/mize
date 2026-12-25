import { describe, expect, it } from 'vitest';
import { parseIngredientBlock, parseProcedureTimes } from '$lib/nlp';
import { buildPrepPlan, pruneMealPlan } from '$lib/planner';
import { setMealOverride } from '$lib/planner/mutations';
import { recipeEntryKey, resolveRecipeVariant } from '$lib/recipe/variants';
import type { MealRecord, RecipeGroup, RecipeRecord } from '$lib/types';

function makeGroup(
  id: string,
  title: string,
  procedure: string,
  ingredients = '',
  optional = false,
): RecipeGroup {
  return {
    id,
    title,
    ingredients: parseIngredientBlock(ingredients),
    procedure,
    times: parseProcedureTimes(procedure),
    ...(optional ? { optional: true } : {}),
  };
}

function makeFocacciaRecipe(): RecipeRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    updatedAt: 1000,
    name: 'Sourdough Focaccia',
    source: '',
    yield: { min: 1, unit: 'loaf' },
    difficulty: 'medium',
    equipment: ['Oven'],
    rating: 5,
    favorite: true,
    groups: [
      makeGroup(
        'g-dough',
        'Mix & Cold Ferment',
        'Mix dough for 15 minutes and refrigerate overnight.',
        '500 g flour',
      ),
      makeGroup(
        'g-bake',
        'Bake Focaccia',
        'Bake at 425°F for 25 minutes. Let cool completely.',
        '2 tbsp olive oil',
      ),
      makeGroup(
        'g-oil',
        'Garlic Herb Dipping Oil',
        'Warm oil with herbs for 10 minutes.',
        '1/4 cup olive oil',
        true,
      ),
    ],
    variants: [
      {
        id: 'v-onion',
        name: 'Caramelized Onion',
        overrides: {
          'g-bake': {
            title: 'Top with Onions & Bake',
            ingredients: parseIngredientBlock('2 tbsp olive oil'),
            procedure: 'Bake at 350°F for 35 minutes. Let cool completely.',
            times: parseProcedureTimes(
              'Bake at 350°F for 35 minutes. Let cool completely.',
            ),
          },
        },
        skippedGroupIds: ['g-oil'],
        insertedGroups: [
          {
            afterGroupId: 'g-dough',
            group: makeGroup(
              'ins-onions',
              'Caramelize Onions',
              'Saute onions slowly on stovetop for 30 minutes.',
              '2 onions',
            ),
          },
          {
            afterGroupId: 'g-bake',
            group: makeGroup(
              'ins-thyme',
              'Optional Crispy Thyme',
              'Fry thyme leaves for 5 minutes.',
              '4 sprigs thyme',
              true,
            ),
          },
        ],
      },
    ],
  };
}

describe('planner variant & optional-step support', () => {
  it('schedules base and variant of the same recipe independently without step or map collisions', () => {
    const focaccia = makeFocacciaRecipe();
    const baseResolved = resolveRecipeVariant(focaccia, undefined, ['g-oil']);
    const onionResolved = resolveRecipeVariant(focaccia, 'v-onion', []);
    const baseKey = recipeEntryKey(focaccia.id);
    const onionKey = recipeEntryKey(focaccia.id, 'v-onion');

    const plan = buildPrepPlan({
      items: [
        {
          recipe: baseResolved.activeRecipe,
          scale: 1,
          entryKey: baseKey,
          displayName: baseResolved.displayName,
        },
        {
          recipe: onionResolved.activeRecipe,
          scale: 1,
          entryKey: onionKey,
          displayName: onionResolved.displayName,
        },
      ],
      serveDate: '2026-12-25',
      serveTime: '18:00',
    });

    const tasks = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));

    // Excluded optional g-oil must not appear on base
    expect(tasks.some((t) => t.id === `${baseKey}:g-oil`)).toBe(false);

    // Distinct task IDs and entryKeys for base vs variant sharing g-dough and g-bake
    const baseDough = tasks.find((t) => t.id === `${baseKey}:g-dough`)!;
    const onionDough = tasks.find((t) => t.id === `${onionKey}:g-dough`)!;
    const baseBake = tasks.find((t) => t.id === `${baseKey}:g-bake`)!;
    const onionBake = tasks.find((t) => t.id === `${onionKey}:g-bake`)!;
    const onionCaramelize = tasks.find((t) => t.id === `${onionKey}:ins-onions`)!;
    const onionThyme = tasks.find((t) => t.id === `${onionKey}:ins-thyme`)!;

    expect(baseDough.entryKey).toBe(baseKey);
    expect(baseDough.recipeName).toBe('Sourdough Focaccia');
    expect(onionDough.entryKey).toBe(onionKey);
    expect(onionDough.recipeName).toBe('Sourdough Focaccia · Caramelized Onion');
    expect(onionCaramelize.entryKey).toBe(onionKey);
    expect(onionThyme.entryKey).toBe(onionKey);

    // Both bakes are 425°F vs 350°F (cool completely) so oven shift propagates ONLY within its own entryKey
    expect(baseBake.ovenTempF).toBe(425);
    expect(onionBake.ovenTempF).toBe(350);
    expect(
      baseBake.reasons.some((r) => r.kind === 'oven-shifted') ||
        onionBake.reasons.some((r) => r.kind === 'oven-shifted'),
    ).toBe(true);
    // Caramelize onions precedes onionBake on Day 0 (propagation via entryKey)
    expect(onionCaramelize.startMinutesBeforeServe!).toBeGreaterThanOrEqual(
      onionBake.startMinutesBeforeServe!,
    );
  });

  it('setMealOverride uses parsePlanTaskId for variant sibling clamping and skips clamping for reheat keys', () => {
    const focaccia = makeFocacciaRecipe();
    const onionResolved = resolveRecipeVariant(focaccia, 'v-onion');
    const baseKey = recipeEntryKey(focaccia.id);
    const onionKey = recipeEntryKey(focaccia.id, 'v-onion');

    let meal: MealRecord = {
      id: 'm-1',
      updatedAt: 1,
      name: 'Bread Feast',
      items: [
        { recipeId: focaccia.id, scale: 1, addedAt: 1 },
        { recipeId: focaccia.id, variantId: 'v-onion', scale: 1, addedAt: 2 },
      ],
      checkedShopKeys: [],
      plan: {
        overrides: {
          // Base recipe override on Day 0 must NOT be touched when clamping variant siblings
          [`${baseKey}:g-dough`]: { dayOffset: 0, minutesBeforeServe: 90 },
          // Variant prerequisite currently on Day 0 -> must be pulled to Day -1
          [`${onionKey}:ins-onions`]: { dayOffset: 0, minutesBeforeServe: 120 },
        },
      },
    };

    meal = setMealOverride(
      meal,
      onionResolved.activeRecipe,
      `${onionKey}:g-bake`,
      { dayOffset: -1 },
    );

    expect(meal.plan?.overrides?.[`${onionKey}:g-bake`]).toEqual({
      dayOffset: -1,
    });
    // Variant sibling pulled back to Day -1 and Day-0 time stripped
    expect(meal.plan?.overrides?.[`${onionKey}:ins-onions`]).toEqual({
      dayOffset: -1,
    });
    // Base recipe override completely untouched
    expect(meal.plan?.overrides?.[`${baseKey}:g-dough`]).toEqual({
      dayOffset: 0,
      minutesBeforeServe: 90,
    });

    // Reheat override must NOT clamp non-reheat siblings
    meal = setMealOverride(
      meal,
      onionResolved.activeRecipe,
      `reheat:${onionKey}:g-bake`,
      { dayOffset: 0, dismissed: true },
    );
    expect(meal.plan?.overrides?.[`${onionKey}:ins-onions`]).toEqual({
      dayOffset: -1,
    });
    expect(meal.plan?.overrides?.[`reheat:${onionKey}:g-bake`]).toEqual({
      dayOffset: 0,
      dismissed: true,
    });
  });

  it('pruneMealPlan preserves overrides for excluded optional steps but prunes deleted variants and skipped steps', () => {
    const focaccia = makeFocacciaRecipe();
    const baseKey = recipeEntryKey(focaccia.id);
    const onionKey = recipeEntryKey(focaccia.id, 'v-onion');
    const deletedVarKey = recipeEntryKey(focaccia.id, 'v-deleted');

    const meal: MealRecord = {
      id: 'm-1',
      updatedAt: 1,
      name: 'Bread Feast',
      items: [
        {
          recipeId: focaccia.id,
          scale: 1,
          addedAt: 1,
          // Temporarily excluded optional step on base
          excludedOptionalGroupIds: ['g-oil'],
        },
        {
          recipeId: focaccia.id,
          variantId: 'v-onion',
          scale: 1,
          addedAt: 2,
          // Temporarily excluded optional inserted step on variant
          excludedOptionalGroupIds: ['ins-thyme'],
        },
        {
          recipeId: focaccia.id,
          variantId: 'v-deleted',
          scale: 1,
          addedAt: 3,
        },
      ],
      checkedShopKeys: [],
      plan: {
        overrides: {
          // Base optional step excluded -> MUST be preserved (allGroups includes g-oil)
          [`${baseKey}:g-oil`]: { dayOffset: -1 },
          // Variant optional inserted step excluded -> MUST be preserved
          [`${onionKey}:ins-thyme`]: { dayOffset: -1 },
          // Variant force-skipped base step g-oil -> MUST be pruned (not in onion allGroups)
          [`${onionKey}:g-oil`]: { dayOffset: -1 },
          // Reheat key on valid variant step -> MUST be preserved
          [`reheat:${onionKey}:g-bake`]: { dismissed: true },
          // Deleted variant entry -> MUST be pruned
          [`${deletedVarKey}:g-dough`]: { dayOffset: -1 },
        },
        checkedSyntheticIds: [
          `reheat:${onionKey}:g-bake`,
          `reheat:${deletedVarKey}:g-bake`,
        ],
      },
    };

    const pruned = pruneMealPlan(meal, [focaccia]);
    expect(Object.keys(pruned.plan?.overrides ?? {}).sort()).toEqual(
      [
        `${baseKey}:g-oil`,
        `${onionKey}:ins-thyme`,
        `reheat:${onionKey}:g-bake`,
      ].sort(),
    );
    expect(pruned.plan?.checkedSyntheticIds).toEqual([
      `reheat:${onionKey}:g-bake`,
    ]);
  });
});
