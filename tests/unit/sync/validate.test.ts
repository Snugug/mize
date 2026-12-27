import { describe, expect, it } from 'vitest';
import {
  sanitizeGroceryList,
  sanitizeMeal,
  sanitizeRecipe,
} from '$lib/sync/validate';

const VALID_RECIPE_ID = '11111111-1111-4111-8111-111111111111';
const VALID_MEAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeRawRecipe(extra: Record<string, unknown> = {}) {
  return {
    id: VALID_RECIPE_ID,
    updatedAt: 5000,
    name: 'Vanilla Ice Cream',
    source: '',
    yield: { min: 1, unit: 'quart' },
    difficulty: 'medium',
    equipment: ['Saucepan'],
    rating: 5,
    favorite: true,
    groups: [
      {
        id: 'g-base',
        title: 'Custard',
        ingredients: [],
        procedure: 'Cook.',
        times: {},
        optional: true,
      },
      {
        id: 'g-bad-opt',
        title: 'Not Optional',
        ingredients: [],
        procedure: 'Churn.',
        times: {},
        optional: 'yes',
      },
      {
        id: 'bad:colon:group',
        title: 'Invalid Group ID',
        ingredients: [],
        procedure: 'Drop me.',
        times: {},
      },
    ],
    ...extra,
  };
}

describe('sanitizeRecipe', () => {
  it('sanitizes groups (boolean optional, safe IDs) and preserves deletedAt tombstones', () => {
    const clean = sanitizeRecipe(makeRawRecipe({ deletedAt: 9000 }));
    expect(clean).toBeDefined();
    expect(clean?.deletedAt).toBe(9000);
    expect(clean?.groups.map((g) => g.id)).toEqual(['g-base', 'g-bad-opt']);
    expect(clean?.groups[0].optional).toBe(true);
    expect('optional' in clean!.groups[1]).toBe(false);
    expect('variants' in clean!).toBe(false);
  });

  it('sanitizes variants, deduplicates safe IDs, rejects colon IDs, trims equipment, and validates overrides/skips/insertions', () => {
    const clean = sanitizeRecipe(
      makeRawRecipe({
        variants: [
          {
            id: 'v-coffee',
            name: '  Coffee  ',
            equipment: ['  Blender ', 'blender', '', 42],
            overrides: {
              'g-base': {
                id: 'should-strip-id',
                title: 'Coffee Custard',
                ingredients: [],
                procedure: 'Steep beans.',
                times: {},
                optional: true,
              },
              'bad:key': {
                ingredients: [],
                procedure: 'Drop me.',
                times: {},
              },
              'g-bad-shape': {
                ingredients: 'not-array',
                procedure: 123,
              },
            },
            skippedGroupIds: ['g-bad-opt', 'bad:skip', 'g-bad-opt'],
            insertedGroups: [
              {
                afterGroupId: null,
                group: {
                  id: 'ins-1',
                  title: 'Swirl',
                  ingredients: [],
                  procedure: 'Fold in.',
                  times: {},
                  optional: true,
                },
              },
              {
                afterGroupId: 'bad:anchor',
                group: {
                  id: 'ins-2',
                  ingredients: [],
                  procedure: 'Dropped anchor.',
                  times: {},
                },
              },
              {
                afterGroupId: 'g-base',
                group: {
                  id: 'bad:ins',
                  ingredients: [],
                  procedure: 'Dropped group id.',
                  times: {},
                },
              },
            ],
          },
          // Duplicate variant id should be deduped
          {
            id: 'v-coffee',
            name: 'Duplicate Coffee',
            overrides: {},
            skippedGroupIds: [],
            insertedGroups: [],
          },
          // Colon in variant id must be rejected
          {
            id: 'bad:variant',
            name: 'Bad Colon',
            overrides: {},
            skippedGroupIds: [],
            insertedGroups: [],
          },
          // Blank name must be rejected
          {
            id: 'v-empty',
            name: '   ',
            overrides: {},
            skippedGroupIds: [],
            insertedGroups: [],
          },
        ],
      }),
    );

    expect(clean?.variants).toHaveLength(1);
    const v = clean!.variants![0];
    expect(v.id).toBe('v-coffee');
    expect(v.name).toBe('Coffee');
    expect(v.equipment).toEqual(['Blender']);
    expect(Object.keys(v.overrides)).toEqual(['g-base']);
    expect('id' in v.overrides['g-base']).toBe(false);
    expect(v.overrides['g-base'].optional).toBe(true);
    expect(v.skippedGroupIds).toEqual(['g-bad-opt']);
    expect(v.insertedGroups).toHaveLength(1);
    expect(v.insertedGroups[0].afterGroupId).toBeNull();
    expect(v.insertedGroups[0].group.id).toBe('ins-1');
    expect(v.insertedGroups[0].group.optional).toBe(true);
  });

  it('omits variants when all supplied variants are malformed', () => {
    const clean = sanitizeRecipe(
      makeRawRecipe({
        variants: [{ id: 'bad:id', name: 'Bad' }],
      }),
    );
    expect(clean).toBeDefined();
    expect('variants' in clean!).toBe(false);
  });

  it('sanitizes recipe history, preserves :alt: ingredient IDs, rejects malformed entries, and strips history on tombstones', () => {
    const clean = sanitizeRecipe(
      makeRawRecipe({
        groups: [
          {
            id: 'g-1',
            ingredients: [
              null,
              { raw: 42 },
              {
                id: 'ing-1',
                raw: '1 cup milk or cream',
                name: 'milk',
                canonicalKey: 'milk',
                scalable: true,
                alternatives: [
                  {
                    id: 'ing-1:alt:1',
                    raw: '1 cup cream',
                    name: 'cream',
                    canonicalKey: 'cream',
                    scalable: true,
                  },
                ],
              },
            ],
            procedure: 'Stir.',
            times: { active: { minMinutes: 5 }, inactive: { minMinutes: 'bad' } },
            makeAhead: { daysAhead: 1, note: 123 },
          },
        ],
        history: [
          {
            id: 'rev-old',
            savedAt: 1000,
            comment: '  Old note  ',
            snapshot: {
              name: 'Old Name',
              source: '',
              yield: { min: 4, max: 2, unit: '' },
              difficulty: 'invalid-diff',
              equipment: ['Skillet', 'skillet', 99],
              groups: [
                { id: 'g-1', ingredients: [], procedure: 'A', times: {} },
                { id: 'g-1', ingredients: [], procedure: 'Dup', times: {} },
              ],
            },
          },
          {
            id: 'rev-new',
            savedAt: 2000,
            comment: 'x'.repeat(600),
            snapshot: {
              name: 'New Name',
              source: 'Book',
              yield: { min: 6, unit: 'servings' },
              difficulty: 'hard',
              equipment: ['Oven'],
              groups: [{ id: 'g-1', ingredients: [], procedure: 'B', times: {} }],
            },
          },
          { id: 'constructor', savedAt: 3000, snapshot: { name: 'Proto' } },
          { id: 'rev-new', savedAt: 2000, snapshot: { name: 'Dup' } },
        ],
      }),
    );

    expect(clean?.groups[0].ingredients).toHaveLength(1);
    expect(clean?.groups[0].ingredients[0].alternatives?.[0].id).toBe('ing-1:alt:1');
    expect(clean?.groups[0].times).toEqual({ active: { minMinutes: 5 } });
    expect(clean?.groups[0].makeAhead).toEqual({ daysAhead: 1 });

    expect(clean?.history).toHaveLength(2);
    expect(clean?.history?.[0].id).toBe('rev-new');
    expect(clean?.history?.[0].comment).toHaveLength(500);
    expect(clean?.history?.[1].id).toBe('rev-old');
    expect(clean?.history?.[1].comment).toBe('Old note');
    expect(clean?.history?.[1].snapshot.yield).toEqual({ min: 4, unit: 'servings' });
    expect(clean?.history?.[1].snapshot.difficulty).toBe('medium');
    expect(clean?.history?.[1].snapshot.equipment).toEqual(['Skillet']);
    expect(clean?.history?.[1].snapshot.groups).toHaveLength(1);

    // Malformed non-array history is deleted cleanly
    const badHist = sanitizeRecipe(makeRawRecipe({ history: 'not-an-array' }));
    expect(badHist).toBeDefined();
    expect('history' in badHist!).toBe(false);

    // Tombstones strip history
    const tomb = sanitizeRecipe(
      makeRawRecipe({
        deletedAt: 5000,
        history: clean?.history,
      }),
    );
    expect(tomb?.deletedAt).toBe(5000);
    expect('history' in tomb!).toBe(false);

    // Out-of-range timestamps and 120 corrupted high-timestamp entries cannot wipe valid revisions
    const corruptEntries = Array.from({ length: 120 }, (_, i) => ({
      id: `bad-${i}`,
      savedAt: 9_000_000_000_000 + i,
      snapshot: null,
    }));
    const resilient = sanitizeRecipe(
      makeRawRecipe({
        imageHash: 'toString',
        history: [
          ...corruptEntries,
          { id: 'too-big-ts', savedAt: 1e20, snapshot: { name: 'Bad', groups: [], yield: { min: 1, unit: 'x' } } },
          {
            id: 'rev-valid',
            savedAt: 4000,
            snapshot: { name: 'Survivor', groups: [], yield: { min: 2, unit: 'servings' } },
          },
        ],
      }),
    );
    expect('imageHash' in resilient!).toBe(false);
    expect(resilient?.history?.map((r) => r.id)).toEqual(['rev-valid']);
    expect(sanitizeRecipe(makeRawRecipe({ updatedAt: 1e20 }))).toBeUndefined();
  });
});

describe('sanitizeMeal and sanitizeGroceryList with variants & optional exclusions', () => {
  it('deduplicates meal items by composite (recipeId, variantId), rejects invalid variantId, and omits empty excludedOptionalGroupIds', () => {
    const meal = sanitizeMeal({
      id: VALID_MEAL_ID,
      updatedAt: 2000,
      name: 'Ice Cream Social',
      checkedShopKeys: [],
      items: [
        {
          recipeId: VALID_RECIPE_ID,
          scale: 1,
          addedAt: 100,
          checkedShopKeys: ['cream'],
          excludedOptionalGroupIds: [],
        },
        {
          recipeId: VALID_RECIPE_ID,
          variantId: 'v-coffee',
          scale: 1,
          addedAt: 100,
          checkedShopKeys: ['coffee'],
          excludedOptionalGroupIds: ['g-opt', 'bad:id', 'g-opt'],
        },
        // Newer duplicate of v-coffee wins
        {
          recipeId: VALID_RECIPE_ID,
          variantId: 'v-coffee',
          scale: 2,
          addedAt: 200,
          checkedShopKeys: ['coffee'],
          excludedOptionalGroupIds: ['g-opt'],
        },
        // Invalid variantId drops entire entry
        {
          recipeId: VALID_RECIPE_ID,
          variantId: 'bad:colon',
          scale: 1,
          addedAt: 300,
        },
      ],
    });

    expect(meal?.items).toEqual([
      {
        recipeId: VALID_RECIPE_ID,
        scale: 1,
        addedAt: 100,
        checkedShopKeys: ['cream'],
      },
      {
        recipeId: VALID_RECIPE_ID,
        variantId: 'v-coffee',
        scale: 2,
        addedAt: 200,
        checkedShopKeys: ['coffee'],
        excludedOptionalGroupIds: ['g-opt'],
      },
    ]);
  });

  it('deduplicates grocery recipes by composite key, rejects invalid variantId, and sanitizes excludedOptionalGroupIds', () => {
    const grocery = sanitizeGroceryList({
      id: 'global',
      updatedAt: 3000,
      recipes: [
        {
          recipeId: VALID_RECIPE_ID,
          scale: 1,
          addedAt: 10,
          checkedShopKeys: ['milk'],
        },
        {
          recipeId: VALID_RECIPE_ID,
          variantId: 'v-strawberry',
          scale: 1.5,
          addedAt: 20,
          checkedShopKeys: ['strawberry'],
          excludedOptionalGroupIds: ['ins-1', 'bad:id', 'ins-1'],
        },
        {
          recipeId: VALID_RECIPE_ID,
          variantId: 'v-bad:colon',
          scale: 1,
          addedAt: 30,
          checkedShopKeys: [],
        },
      ],
      manualItems: [],
    });

    expect(grocery?.recipes).toEqual([
      {
        recipeId: VALID_RECIPE_ID,
        scale: 1,
        addedAt: 10,
        checkedShopKeys: ['milk'],
      },
      {
        recipeId: VALID_RECIPE_ID,
        variantId: 'v-strawberry',
        scale: 1.5,
        addedAt: 20,
        checkedShopKeys: ['strawberry'],
        excludedOptionalGroupIds: ['ins-1'],
      },
    ]);
  });
});
