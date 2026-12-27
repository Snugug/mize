import { describe, expect, it } from 'vitest';
import { parseIngredientBlock } from '$lib/nlp/ingredients';
import {
  isSafeId,
  matchesVariantQuery,
  parsePlanTaskId,
  parseRecipeEntryKey,
  recipeEntryKey,
  resolveRecipeVariant,
  SAFE_ID_RE,
  VARIANT_KEY_SEP,
} from '$lib/recipe/variants';
import type { RecipeGroup, RecipeRecord, RecipeVariant } from '$lib/types';

function makeGroup(
  id: string,
  title: string | undefined,
  ingredientsText: string,
  procedure: string,
  extra: Partial<RecipeGroup> = {},
): RecipeGroup {
  return {
    id,
    ...(title !== undefined ? { title } : {}),
    ingredients: parseIngredientBlock(ingredientsText),
    procedure,
    times: { active: { minMinutes: 10 } },
    ...extra,
  };
}

function makeBaseRecipe(variants?: RecipeVariant[]): RecipeRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    updatedAt: 1000,
    name: 'Vanilla Ice Cream',
    source: 'Test Kitchen',
    yield: { min: 1, unit: 'quart' },
    difficulty: 'medium',
    equipment: ['Ice Cream Maker', 'Saucepan'],
    rating: 5,
    favorite: true,
    groups: [
      makeGroup(
        'g-custard',
        'Steep & Custard',
        '2 cups heavy cream\n1 cup whole milk\n1 vanilla bean',
        'Steep vanilla bean in dairy and whisk with yolks.',
        { makeAhead: { daysAhead: 2, note: 'Chill base ahead' } },
      ),
      makeGroup(
        'g-churn',
        'Churn & Freeze',
        '1 pinch kosher salt',
        'Churn in ice cream maker until thick.',
      ),
      makeGroup(
        'g-sauce',
        'Warm Vanilla Glaze',
        '2 tbsp sugar',
        'Simmer glaze gently.',
        { optional: true },
      ),
    ],
    ...(variants ? { variants } : {}),
  };
}

describe('variant key & ID helpers', () => {
  it('validates safe IDs without colons', () => {
    expect(SAFE_ID_RE.test('coffee-1')).toBe(true);
    expect(isSafeId('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isSafeId('bad:id')).toBe(false);
    expect(isSafeId('bad::id')).toBe(false);
    expect(isSafeId('')).toBe(false);
    expect(isSafeId('with space')).toBe(false);
    expect(isSafeId(123)).toBe(false);
    expect(isSafeId('constructor')).toBe(false);
    expect(isSafeId('toString')).toBe(false);
    expect(isSafeId('a'.repeat(129))).toBe(false);
    expect(isSafeId('a'.repeat(128))).toBe(true);
  });

  it('round-trips recipeEntryKey and parseRecipeEntryKey with v1 compatibility', () => {
    expect(VARIANT_KEY_SEP).toBe('::');
    expect(recipeEntryKey('rec-1')).toBe('rec-1');
    expect(recipeEntryKey('rec-1', undefined)).toBe('rec-1');
    expect(recipeEntryKey('rec-1', '')).toBe('rec-1');
    expect(recipeEntryKey('rec-1', 'var-1')).toBe('rec-1::var-1');

    expect(parseRecipeEntryKey('rec-1')).toEqual({ recipeId: 'rec-1' });
    expect(parseRecipeEntryKey('rec-1::var-1')).toEqual({
      recipeId: 'rec-1',
      variantId: 'var-1',
    });
    expect(parseRecipeEntryKey('rec-1::')).toEqual({
      recipeId: 'rec-1',
      variantId: undefined,
    });
  });

  it('parses base, variant, and reheat planner task IDs unambiguously', () => {
    expect(parsePlanTaskId('r1:g1')).toEqual({
      isReheat: false,
      entryKey: 'r1',
      groupId: 'g1',
    });
    expect(parsePlanTaskId('r1::v1:g1')).toEqual({
      isReheat: false,
      entryKey: 'r1::v1',
      groupId: 'g1',
    });
    expect(parsePlanTaskId('reheat:r1::v1:g1')).toEqual({
      isReheat: true,
      entryKey: 'r1::v1',
      groupId: 'g1',
    });
    expect(parsePlanTaskId('reheat:r1:g1')).toEqual({
      isReheat: true,
      entryKey: 'r1',
      groupId: 'g1',
    });
    expect(parsePlanTaskId('orphan')).toEqual({
      isReheat: false,
      entryKey: 'orphan',
      groupId: '',
    });
  });
});

describe('resolveRecipeVariant', () => {
  it('passes through base recipe unchanged and handles optional exclusions', () => {
    const base = makeBaseRecipe();
    const res = resolveRecipeVariant(base);
    expect(res.variant).toBeUndefined();
    expect(res.displayName).toBe('Vanilla Ice Cream');
    expect(res.allGroups.map((g) => g.id)).toEqual([
      'g-custard',
      'g-churn',
      'g-sauce',
    ]);
    expect(res.activeRecipe.groups.map((g) => g.id)).toEqual([
      'g-custard',
      'g-churn',
      'g-sauce',
    ]);

    // Excluding an optional step removes it from activeRecipe but keeps it in allGroups
    // Attempting to exclude a non-optional step has no effect
    const filtered = resolveRecipeVariant(base, undefined, [
      'g-sauce',
      'g-custard',
    ]);
    expect(filtered.allGroups.map((g) => g.id)).toEqual([
      'g-custard',
      'g-churn',
      'g-sauce',
    ]);
    expect(filtered.activeRecipe.groups.map((g) => g.id)).toEqual([
      'g-custard',
      'g-churn',
    ]);
  });

  it('replaces overridden steps completely across JSON round-trip without resurrecting cleared base fields', () => {
    const coffee: RecipeVariant = {
      id: 'v-coffee',
      name: 'Coffee',
      equipment: ['saucepan', 'Fine Mesh Strainer'],
      overrides: {
        'g-custard': {
          // Intentionally omit title, makeAhead, and optional to prove zero fallback to base
          ingredients: parseIngredientBlock(
            '2 cups heavy cream\n1 cup whole milk\n1/2 cup whole coffee beans',
          ),
          procedure: 'Steep cracked coffee beans for 1 hour, then strain.',
          times: { active: { minMinutes: 15 }, inactive: { minMinutes: 60 } },
        },
        'g-sauce': {
          title: 'Espresso Drizzle',
          ingredients: parseIngredientBlock('2 tbsp espresso'),
          procedure: 'Drizzle over scoops.',
          times: { active: { minMinutes: 2 } },
          // optional omitted -> becomes required in this variant
        },
      },
      skippedGroupIds: [],
      insertedGroups: [],
    };

    const roundTripped: RecipeRecord = JSON.parse(
      JSON.stringify(makeBaseRecipe([coffee])),
    );
    const res = resolveRecipeVariant(roundTripped, 'v-coffee', ['g-sauce']);

    expect(res.variant?.id).toBe('v-coffee');
    expect(res.displayName).toBe('Vanilla Ice Cream · Coffee');
    // Case-insensitive equipment merge preserving base casing and order
    expect(res.activeRecipe.equipment).toEqual([
      'Ice Cream Maker',
      'Saucepan',
      'Fine Mesh Strainer',
    ]);

    const custard = res.allGroups[0];
    expect(custard.id).toBe('g-custard');
    expect(custard.title).toBeUndefined();
    expect(custard.makeAhead).toBeUndefined();
    expect(custard.optional).toBeUndefined();
    expect(custard.procedure).toContain('coffee beans');

    // g-sauce override dropped optional: true, so excluding 'g-sauce' must NOT exclude it
    expect(res.activeRecipe.groups.map((g) => g.id)).toEqual([
      'g-custard',
      'g-churn',
      'g-sauce',
    ]);
  });

  it('supports force-skipping required & optional base steps, leading/middle/trailing insertions, and orphaned anchor fallback', () => {
    const strawberry: RecipeVariant = {
      id: 'v-strawberry',
      name: 'Strawberry',
      equipment: ['Blender'],
      overrides: {},
      skippedGroupIds: ['g-custard', 'g-sauce'],
      insertedGroups: [
        {
          afterGroupId: null,
          group: makeGroup(
            'ins-macerate',
            'Macerate Strawberries',
            '1 lb strawberries\n1/2 cup sugar',
            'Toss berries with sugar and blend smooth.',
          ),
        },
        {
          afterGroupId: 'g-custard',
          group: makeGroup(
            'ins-after-skipped',
            'Fold Cream',
            '2 cups heavy cream',
            'Whisk cold cream into berry puree.',
          ),
        },
        {
          afterGroupId: 'g-churn',
          group: makeGroup(
            'ins-chips',
            'Chocolate Chip Swirl',
            '1/2 cup dark chocolate chips',
            'Fold chips in during last minute of churning.',
            { optional: true },
          ),
        },
        {
          afterGroupId: 'deleted-anchor-id',
          group: makeGroup(
            'ins-orphan',
            'Orphan Recovery Step',
            '1 tsp lemon juice',
            'Stir in lemon juice.',
          ),
        },
      ],
    };

    const base = makeBaseRecipe([strawberry]);
    const res = resolveRecipeVariant(base, 'v-strawberry', ['ins-chips']);

    // Skipped base steps omitted; insertions preserved in anchor order + orphan appended at end
    expect(res.allGroups.map((g) => g.id)).toEqual([
      'ins-macerate',
      'ins-after-skipped',
      'g-churn',
      'ins-chips',
      'ins-orphan',
    ]);
    // Optional inserted step excluded from activeRecipe when listed in excludedOptionalGroupIds
    expect(res.activeRecipe.groups.map((g) => g.id)).toEqual([
      'ins-macerate',
      'ins-after-skipped',
      'g-churn',
      'ins-orphan',
    ]);
    expect(res.activeRecipe.equipment).toEqual([
      'Ice Cream Maker',
      'Saucepan',
      'Blender',
    ]);
  });

  it('falls back cleanly to base when variantId is unknown', () => {
    const base = makeBaseRecipe([
      {
        id: 'v-coffee',
        name: 'Coffee',
        overrides: {},
        skippedGroupIds: [],
        insertedGroups: [],
      },
    ]);
    const res = resolveRecipeVariant(base, 'v-missing');
    expect(res.variant).toBeUndefined();
    expect(res.displayName).toBe('Vanilla Ice Cream');
    expect(res.allGroups).toEqual(base.groups);
    expect(res.activeRecipe.equipment).toEqual(base.equipment);
  });
});

describe('matchesVariantQuery', () => {
  it('matches variant name, equipment, overridden content, and inserted steps', () => {
    const base = makeBaseRecipe([
      {
        id: 'v-coffee',
        name: 'Vietnamese Coffee',
        equipment: ['Phin Filter'],
        overrides: {
          'g-custard': {
            title: 'Condensed Milk Base',
            ingredients: parseIngredientBlock('1 can sweetened condensed milk'),
            procedure: 'Whisk brewed espresso into condensed milk.',
            times: {},
          },
        },
        skippedGroupIds: [],
        insertedGroups: [
          {
            afterGroupId: 'g-churn',
            group: makeGroup(
              'ins-1',
              'Cacao Nib Fold',
              '1/4 cup cacao nibs',
              'Scatter crunchy nibs throughout.',
            ),
          },
        ],
      },
    ]);

    expect(matchesVariantQuery(base, 'vietnamese')).toBe(true);
    expect(matchesVariantQuery(base, 'PHIN FILTER')).toBe(true);
    expect(matchesVariantQuery(base, 'condensed milk')).toBe(true);
    expect(matchesVariantQuery(base, 'espresso')).toBe(true);
    expect(matchesVariantQuery(base, 'cacao nibs')).toBe(true);
    expect(matchesVariantQuery(base, 'crunchy')).toBe(true);
    expect(matchesVariantQuery(base, 'cacao nib fold')).toBe(true);
    expect(matchesVariantQuery(base, 'matcha')).toBe(false);
    expect(matchesVariantQuery(base, '')).toBe(false);
    expect(matchesVariantQuery(makeBaseRecipe(), 'coffee')).toBe(false);
  });
});
