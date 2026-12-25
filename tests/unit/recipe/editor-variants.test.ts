import { describe, expect, it } from 'vitest';
import { isDraftMeaningful } from '$lib/state/drafts.svelte';
import {
  createVariantRecord,
  customizeBaseStepInList,
  insertVariantStepInList,
  isOverrideEquivalentToBase,
  normalizeVariantsForSave,
  pruneVariantsForRemovedBaseGroup,
  resetVariantOverrideInList,
  restoreBaseStepInList,
  skipBaseStepInList,
  toStepOverride,
  updateVariantOverrideInList,
} from '$lib/state/recipe-editor-variants';
import type { RecipeDraftRecord, RecipeGroup, RecipeVariant } from '$lib/types';

function makeGroup(
  id: string,
  title: string,
  opts: Partial<RecipeGroup> = {},
): RecipeGroup {
  return {
    id,
    title,
    ingredients: [
      {
        id: `${id}-ing`,
        raw: '1 cup cream',
        amount: { min: 1 },
        unit: 'cup',
        name: 'cream',
        canonicalKey: 'cream',
        scalable: true,
      },
    ],
    procedure: `Do ${title}`,
    times: { active: { minMinutes: 10 } },
    ...opts,
  };
}

describe('recipe-editor-variants', () => {
  it('customizes a base step and replaces it completely on update (clearing optional/title/makeAhead)', () => {
    const g1 = makeGroup('g1', 'Base Custard', {
      optional: true,
      makeAhead: { daysAhead: 1, note: 'Chill overnight' },
    });
    let variants: RecipeVariant[] = [createVariantRecord('Coffee', 'Espresso machine, blender')];
    const vid = variants[0].id;
    expect(variants[0].equipment).toEqual(['Espresso machine', 'blender']);

    variants = customizeBaseStepInList(variants, vid, g1);
    expect(variants[0].overrides.g1.title).toBe('Base Custard');
    expect(variants[0].overrides.g1.optional).toBe(true);

    // Complete-step update clearing title, optional, and makeAhead
    variants = updateVariantOverrideInList(variants, vid, 'g1', {
      id: 'g1',
      ingredients: g1.ingredients,
      procedure: 'Steep coffee beans in cream.',
      times: {},
    });
    const roundTripped = JSON.parse(JSON.stringify(variants[0].overrides.g1));
    expect(roundTripped.title).toBeUndefined();
    expect(roundTripped.optional).toBeUndefined();
    expect(roundTripped.makeAhead).toBeUndefined();
    expect(roundTripped.procedure).toBe('Steep coffee beans in cream.');

    variants = resetVariantOverrideInList(variants, vid, 'g1');
    expect(variants[0].overrides.g1).toBeUndefined();
  });

  it('skips and restores base steps and clears override on skip', () => {
    const g1 = makeGroup('g1', 'Garnish', { optional: true });
    let variants = [createVariantRecord('Plain')];
    const vid = variants[0].id;

    variants = customizeBaseStepInList(variants, vid, g1);
    variants = skipBaseStepInList(variants, vid, 'g1');
    expect(variants[0].overrides.g1).toBeUndefined();
    expect(variants[0].skippedGroupIds).toEqual(['g1']);

    variants = restoreBaseStepInList(variants, vid, 'g1');
    expect(variants[0].skippedGroupIds).toEqual([]);
  });

  it('prunes overrides/skips and re-anchors inserted steps when a base group is removed', () => {
    const g1 = makeGroup('g1', 'Step 1');
    const g2 = makeGroup('g2', 'Step 2');
    const g3 = makeGroup('g3', 'Step 3');
    const baseGroups = [g1, g2, g3];

    let variants = [createVariantRecord('Coffee')];
    const vid = variants[0].id;
    variants = customizeBaseStepInList(variants, vid, g2);
    variants = skipBaseStepInList(variants, vid, 'g1');
    variants = insertVariantStepInList(
      variants,
      vid,
      'g2',
      makeGroup('ins-after-g2', 'Fold Espresso'),
    );
    variants = insertVariantStepInList(
      variants,
      vid,
      'g1',
      makeGroup('ins-after-g1', 'Grind Beans'),
    );

    // Removing middle g2 re-anchors ins-after-g2 to g1 and drops g2 override
    const afterRemoveG2 = pruneVariantsForRemovedBaseGroup(
      variants,
      baseGroups,
      'g2',
    );
    expect(afterRemoveG2[0].overrides.g2).toBeUndefined();
    expect(
      afterRemoveG2[0].insertedGroups.find((i) => i.group.id === 'ins-after-g2')
        ?.afterGroupId,
    ).toBe('g1');

    // Removing first g1 re-anchors both inserted steps to null and drops g1 skip
    const afterRemoveG1 = pruneVariantsForRemovedBaseGroup(
      afterRemoveG2,
      [g1, g3],
      'g1',
    );
    expect(afterRemoveG1[0].skippedGroupIds).toEqual([]);
    expect(
      afterRemoveG1[0].insertedGroups.map((i) => i.afterGroupId),
    ).toEqual([null, null]);
  });

  it('normalizes variants on save: trims names, dedupes equipment, strips empty inserted steps, and prunes removed empty base steps', () => {
    const g1 = makeGroup('g1', 'Base');
    const gEmpty: RecipeGroup = {
      id: 'g-empty',
      ingredients: [],
      procedure: '',
      times: {},
    };
    const emptyIns: RecipeGroup = {
      id: 'ins-empty',
      ingredients: [],
      procedure: '   ',
      times: {},
    };
    const realIns = makeGroup('ins-real', 'Chocolate Chips', {
      optional: true,
    });

    const raw: RecipeVariant[] = [
      {
        id: 'v1',
        name: '  ',
        equipment: [' Blender ', 'blender', ''],
        overrides: {
          'g-empty': { ingredients: [], procedure: 'x', times: {} },
        },
        skippedGroupIds: ['g-empty', 'missing'],
        insertedGroups: [
          { afterGroupId: 'g-empty', group: realIns },
          { afterGroupId: 'g1', group: emptyIns },
        ],
      },
    ];

    const normalized = normalizeVariantsForSave(raw, [g1, gEmpty], [g1]);
    expect(normalized).toHaveLength(1);
    expect(normalized[0].name).toBe('Variant');
    expect(normalized[0].equipment).toEqual(['Blender']);
    expect(normalized[0].overrides).toEqual({});
    expect(normalized[0].skippedGroupIds).toEqual([]);
    expect(normalized[0].insertedGroups).toEqual([
      { afterGroupId: 'g1', group: realIns },
    ]);
  });

  it('detects base-equivalent overrides ignoring blank newlines and trailing whitespace, and strips no-op overrides on save', () => {
    const base = makeGroup('g1', 'Steep Dairy', {
      procedure: 'Heat cream.\nSteep vanilla.',
    });
    const identical = toStepOverride(base);
    expect(isOverrideEquivalentToBase(identical, base)).toBe(true);

    // Extra blank lines and trailing whitespace still match base
    const whitespaceOnly = {
      ...toStepOverride(base),
      title: 'Steep Dairy   ',
      ingredients: [
        { ...base.ingredients[0], raw: '1 cup cream   ' },
      ],
      procedure: 'Heat cream.   \n\nSteep vanilla.  \n\n',
      times: { active: { minMinutes: 10 }, manualFields: { active: true } },
    };
    expect(isOverrideEquivalentToBase(whitespaceOnly, base)).toBe(true);

    // Actual wording, optional, or time change is not equivalent
    expect(
      isOverrideEquivalentToBase(
        { ...identical, procedure: 'Heat cream.\nSteep coffee.' },
        base,
      ),
    ).toBe(false);
    expect(
      isOverrideEquivalentToBase({ ...identical, optional: true }, base),
    ).toBe(false);
    expect(
      isOverrideEquivalentToBase(
        { ...identical, times: { active: { minMinutes: 20 } } },
        base,
      ),
    ).toBe(false);

    // normalizeVariantsForSave drops no-op overrides while keeping real ones
    const v1: RecipeVariant = {
      ...createVariantRecord('Coffee'),
      overrides: { g1: whitespaceOnly },
    };
    const saved = normalizeVariantsForSave([v1], [base], [base]);
    expect(saved[0].overrides).toEqual({});
  });

  it('treats a draft with variants as meaningful', () => {
    const draft: RecipeDraftRecord = {
      key: 'recipe:new',
      updatedAt: 1,
      name: '',
      source: '',
      yieldInput: '4 servings',
      difficulty: 'medium',
      equipmentInput: '',
      rating: 0,
      favorite: false,
      groups: [{ id: 'g1', ingredients: [], procedure: '', times: {} }],
      variants: [createVariantRecord('Coffee')],
    };
    expect(isDraftMeaningful(draft)).toBe(true);
  });
});
