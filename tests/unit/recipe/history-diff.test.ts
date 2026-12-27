import { describe, expect, it } from 'vitest';
import {
  collapseUnchangedIngredientDiffs,
  computeMovedGroupIds,
  diffIngredientLines,
  diffRecipeSnapshots,
  diffWords,
} from '$lib/recipe/history-diff';
import { extractRecipeSnapshot, snapshotsEqual } from '$lib/recipe/history';
import { parseIngredientBlock } from '$lib/nlp';
import type { RecipeGroup, RecipeRecord, RecipeSnapshot } from '$lib/types';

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

function makeSnapshot(overrides: Partial<RecipeSnapshot> = {}): RecipeSnapshot {
  return {
    name: 'Rustic Apple Galette',
    source: 'https://example.com/galette',
    yield: { min: 8, unit: 'slices' },
    difficulty: 'medium',
    equipment: ['Sheet pan', 'Rolling pin'],
    groups: [
      makeGroup(
        'g-1',
        'Make Dough',
        '2 cups flour\n1 tsp salt\n1 cup butter',
        'Cut butter into flour and chill 30 minutes.',
        { times: { active: { minMinutes: 10 }, rest: { minMinutes: 30 } } },
      ),
      makeGroup(
        'g-2',
        'Bake Galette',
        '4 Honeycrisp apples\n1/4 cup sugar',
        'Bake at 350°F for 20 min until golden.',
        { times: { active: { minMinutes: 15 }, inactive: { minMinutes: 20 } } },
      ),
    ],
    ...overrides,
  };
}

describe('history diff text & list helpers', () => {
  it('diffWords produces crisp word-level segments and strips common prefix/suffix on long procedures', () => {
    const segs = diffWords(
      'Bake at 350°F for 20 min until golden.',
      'Bake at 375°F for 25 min until golden.',
    );
    expect(segs.some((s) => s.kind === 'del' && s.text.includes('350°F'))).toBe(true);
    expect(segs.some((s) => s.kind === 'add' && s.text.includes('375°F'))).toBe(true);
    expect(segs.some((s) => s.kind === 'same' && s.text.includes('Bake at'))).toBe(true);

    // 1-word edit inside a 600-word procedure still renders word-level diff after prefix/suffix trimming
    const prefix = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ');
    const suffix = Array.from({ length: 300 }, (_, i) => `tail${i}`).join(' ');
    const longDiff = diffWords(`${prefix} mild ${suffix}`, `${prefix} spicy ${suffix}`);
    expect(longDiff.some((s) => s.kind === 'del' && s.text.trim() === 'mild')).toBe(true);
    expect(longDiff.some((s) => s.kind === 'add' && s.text.trim() === 'spicy')).toBe(true);
    expect(longDiff.some((s) => s.kind === 'same')).toBe(true);

    // Appending/deleting trailing words does NOT falsely delete the last unchanged word
    const appended = diffWords('Add salt', 'Add salt and pepper');
    expect(appended).toEqual([
      { kind: 'same', text: 'Add salt' },
      { kind: 'add', text: ' and pepper' },
    ]);
    const trimmed = diffWords('Stir well', 'Stir');
    expect(trimmed).toEqual([
      { kind: 'same', text: 'Stir' },
      { kind: 'del', text: ' well' },
    ]);

    // Changed middle exceeding 800 tokens falls back cleanly to whole-block del/add
    const hugeA = Array.from({ length: 420 }, (_, i) => `alpha${i}`).join(' ');
    const hugeB = Array.from({ length: 420 }, (_, i) => `beta${i}`).join(' ');
    const fallback = diffWords(hugeA, hugeB);
    expect(fallback).toEqual([
      { kind: 'del', text: hugeA },
      { kind: 'add', text: hugeB },
    ]);
  });

  it('diffIngredientLines uses index-based LCS for duplicate lines and collapses long unchanged runs', () => {
    const dupDiff = diffIngredientLines(['1 tsp salt', '1 tsp salt'], ['1 tsp salt']);
    expect(dupDiff.filter((d) => d.kind === 'same')).toHaveLength(1);
    expect(dupDiff.filter((d) => d.kind === 'del')).toHaveLength(1);

    const many = [
      { kind: 'same' as const, text: 'a' },
      { kind: 'same' as const, text: 'b' },
      { kind: 'same' as const, text: 'c' },
      { kind: 'same' as const, text: 'd' },
      { kind: 'same' as const, text: 'e' },
      { kind: 'del' as const, text: '1 tsp salt' },
      { kind: 'add' as const, text: '2 tsp salt' },
      { kind: 'same' as const, text: 'f' },
      { kind: 'same' as const, text: 'g' },
      { kind: 'same' as const, text: 'h' },
      { kind: 'same' as const, text: 'i' },
      { kind: 'same' as const, text: 'j' },
    ];
    const collapsed = collapseUnchangedIngredientDiffs(many);
    expect(collapsed.some((item) => item.kind === 'collapsed' && item.count === 4)).toBe(
      true,
    );
    expect(collapsed.filter((item) => item.kind === 'collapsed')).toHaveLength(2);
    // Keeps 1 context line before and after edit
    expect(collapsed.some((item) => item.kind === 'same' && item.text === 'e')).toBe(true);
    expect(collapsed.some((item) => item.kind === 'same' && item.text === 'f')).toBe(true);
  });

  it('computeMovedGroupIds uses LIS to flag only minimal moved steps', () => {
    const moved = computeMovedGroupIds(['A', 'B', 'C', 'D'], ['B', 'C', 'D', 'A']);
    expect([...moved]).toEqual(['A']);
  });
});

describe('diffRecipeSnapshots', () => {
  it('handles initial revision and canonically equal Note-only revision', () => {
    const snap = makeSnapshot();
    const initial = diffRecipeSnapshots(undefined, snap);
    expect(initial.isInitial).toBe(true);
    expect(initial.categories).toEqual(['Initial']);
    expect(initial.stepChanges).toEqual([]);

    const noteOnly = diffRecipeSnapshots(snap, {
      ...snap,
      equipment: ['rolling pin', 'Sheet pan'],
    });
    expect(noteOnly.isInitial).toBe(false);
    expect(noteOnly.categories).toEqual(['Note']);
  });

  it('diffs metadata, equipment, and photo states cleanly', () => {
    const prev = makeSnapshot({ imageHash: 'hash-old' });
    const curr = makeSnapshot({
      name: 'Spiced Apple Galette',
      source: 'Grandma',
      yield: { min: 6, max: 8, unit: 'slices' },
      difficulty: 'hard',
      equipment: ['Sheet pan', 'Pastry brush'],
      imageHash: 'hash-new',
    });

    const diff = diffRecipeSnapshots(prev, curr);
    expect(diff.categories).toContain('Title');
    expect(diff.categories).toContain('Yield');
    expect(diff.categories).toContain('Equipment');
    expect(diff.categories).toContain('Photo');
    expect(diff.metaChanges.map((m) => m.field)).toEqual([
      'name',
      'source',
      'yield',
      'difficulty',
    ]);
    expect(diff.equipmentDiff).toEqual({
      added: ['Pastry brush'],
      removed: ['Rolling pin'],
    });
    expect(diff.photoDiff).toEqual({
      kind: 'changed',
      beforeHash: 'hash-old',
      afterHash: 'hash-new',
    });
  });

  it('diffs added, removed, reordered, simultaneously reordered+edited, and sub-recipe variant/scale steps', () => {
    const subRecipeTarget: RecipeRecord = {
      id: 'sub-crust',
      updatedAt: 1000,
      name: 'Pie Crust',
      source: '',
      yield: { min: 1, unit: 'crust' },
      difficulty: 'easy',
      equipment: [],
      rating: 0,
      favorite: false,
      groups: [],
      variants: [
        {
          id: 'v-gf',
          name: 'Gluten-Free',
          overrides: {},
          skippedGroupIds: [],
          insertedGroups: [],
        },
      ],
    };
    const recipeMap = new Map<string, RecipeRecord>([[subRecipeTarget.id, subRecipeTarget]]);

    const prev = makeSnapshot({
      groups: [
        makeGroup('g-1', 'Crust', '', '', {
          subRecipe: { recipeId: 'sub-crust' },
        }),
        makeGroup('g-2', 'Filling', '4 apples', 'Slice apples.', {
          optional: false,
          times: { active: { minMinutes: 10 } },
        }),
        makeGroup('g-keep', 'Chill', '', 'Chill 10 min.'),
        makeGroup('g-3', 'Glaze', '2 tbsp jam', 'Brush jam.', { optional: true }),
      ],
    });
    const curr = makeSnapshot({
      groups: [
        makeGroup('g-2', 'Apple Filling', '5 apples', 'Slice apples thinly.', {
          optional: true,
          makeAhead: { daysAhead: 1, note: 'Chill overnight' },
          times: { active: { minMinutes: 15 } },
        }),
        makeGroup('g-keep', 'Chill', '', 'Chill 10 min.'),
        makeGroup('g-1', 'Crust', '', '', {
          subRecipe: { recipeId: 'sub-crust', variantId: 'v-gf', scale: 2 },
        }),
        makeGroup('g-4', 'Serve', '1 scoop vanilla ice cream', 'Serve warm.'),
      ],
    });

    const diff = diffRecipeSnapshots(prev, curr, recipeMap);
    expect(diff.categories).toContain('Steps');
    expect(diff.categories).toContain('Ingredients');

    const crust = diff.stepChanges.find((s) => s.groupId === 'g-1')!;
    expect(crust.kind).toBe('modified');
    expect(crust.stepNumberBefore).toBe(1);
    expect(crust.stepNumberAfter).toBe(3);
    expect(crust.subRecipeChange).toEqual({
      before: 'Pie Crust',
      after: 'Pie Crust · Gluten-Free (2×)',
    });

    const filling = diff.stepChanges.find((s) => s.groupId === 'g-2')!;
    expect(filling.kind).toBe('modified');
    expect(filling.titleChange).toEqual({ before: 'Filling', after: 'Apple Filling' });
    expect(filling.optionalChange).toEqual({ before: false, after: true });
    expect(filling.makeAheadChange?.after).toContain('1 day ahead');

    expect(diff.stepChanges.find((s) => s.groupId === 'g-3')?.kind).toBe('removed');
    expect(diff.stepChanges.find((s) => s.groupId === 'g-4')?.kind).toBe('added');
  });

  it('diffs variant renames, equipment, skips, override edits, inserted step edits, and same-anchor reorders', () => {
    const prev = makeSnapshot({
      variants: [
        {
          id: 'v-1',
          name: 'Pear',
          equipment: ['Peeler'],
          overrides: {
            'g-2': {
              title: 'Bake Galette',
              ingredients: parseIngredientBlock('4 Bartlett pears'),
              procedure: 'Bake at 350°F.',
              times: {},
            },
          },
          skippedGroupIds: [],
          insertedGroups: [
            {
              afterGroupId: 'g-1',
              group: makeGroup('ins-a', 'Ginger Sugar', '1 tbsp ginger', 'Mix sugar.'),
            },
            {
              afterGroupId: 'g-1',
              group: makeGroup('ins-b', 'Lemon Zest', '1 tsp zest', 'Zest lemon.'),
            },
          ],
        },
        {
          id: 'v-removed',
          name: 'Peach',
          overrides: {},
          skippedGroupIds: [],
          insertedGroups: [],
        },
      ],
    });

    const curr = makeSnapshot({
      variants: [
        {
          id: 'v-1',
          name: 'Ginger Pear',
          equipment: ['Peeler', 'Microplane'],
          overrides: {
            'g-2': {
              title: 'Bake Galette',
              ingredients: parseIngredientBlock('4 Bosc pears'),
              procedure: 'Bake at 375°F.',
              times: {},
            },
          },
          skippedGroupIds: ['g-1'],
          insertedGroups: [
            {
              afterGroupId: 'g-1',
              group: makeGroup('ins-b', 'Lemon Zest', '1 tsp zest', 'Zest lemon.'),
            },
            {
              afterGroupId: 'g-2',
              group: makeGroup('ins-a', 'Ginger Sugar', '2 tbsp ginger', 'Mix sugar.'),
            },
          ],
        },
        {
          id: 'v-added',
          name: 'Plum',
          overrides: {},
          skippedGroupIds: [],
          insertedGroups: [],
        },
      ],
    });

    expect(snapshotsEqual(prev, curr)).toBe(false);
    const diff = diffRecipeSnapshots(prev, curr);
    expect(diff.categories).toContain('Variants');

    const v1 = diff.variantChanges.find((v) => v.variantId === 'v-1')!;
    expect(v1.kind).toBe('modified');
    expect(v1.nameChange).toEqual({ before: 'Pear', after: 'Ginger Pear' });
    expect(v1.equipmentDiff).toEqual({ added: ['Microplane'], removed: [] });
    expect(v1.skippedChanges).toEqual([{ kind: 'skipped', stepLabel: 'Make Dough' }]);
    expect(v1.stepChanges.some((s) => s.groupId === 'g-2' && s.kind === 'modified')).toBe(
      true,
    );
    expect(v1.stepChanges.some((s) => s.groupId === 'ins-a' && s.kind === 'modified')).toBe(
      true,
    );
    expect(v1.anchorChanges.some((a) => a.stepLabel === 'Ginger Sugar')).toBe(true);
    expect(diff.variantChanges.find((v) => v.variantId === 'v-removed')?.kind).toBe(
      'removed',
    );
    expect(diff.variantChanges.find((v) => v.variantId === 'v-added')?.kind).toBe('added');

    // Same-anchor reorder only must still produce a variant diff (parity with snapshotsEqual)
    const sameAnchorA = makeSnapshot({
      variants: [
        {
          id: 'v-1',
          name: 'Pear',
          overrides: {},
          skippedGroupIds: [],
          insertedGroups: [
            {
              afterGroupId: 'g-1',
              group: makeGroup('ins-a', 'Step A', '', 'Do A.'),
            },
            {
              afterGroupId: 'g-1',
              group: makeGroup('ins-b', 'Step B', '', 'Do B.'),
            },
          ],
        },
      ],
    });
    const sameAnchorB = extractRecipeSnapshot({
      id: 'x',
      updatedAt: 1,
      rating: 0,
      favorite: false,
      ...structuredClone(sameAnchorA),
    });
    sameAnchorB.variants![0].insertedGroups.reverse();
    expect(snapshotsEqual(sameAnchorA, sameAnchorB)).toBe(false);
    const reorderDiff = diffRecipeSnapshots(sameAnchorA, sameAnchorB);
    expect(reorderDiff.variantChanges).toHaveLength(1);
    expect(reorderDiff.categories).toContain('Variants');

    // Parity: blank ingredient lines, untrimmed yield unit, and variant list order match snapshotsEqual
    const parityA = makeSnapshot({
      yield: { min: 4, unit: 'servings' },
      variants: [
        { id: 'v-a', name: 'A', overrides: {}, skippedGroupIds: [], insertedGroups: [] },
        { id: 'v-b', name: 'B', overrides: {}, skippedGroupIds: [], insertedGroups: [] },
      ],
    });
    const parityB = makeSnapshot({
      yield: { min: 4, unit: '  servings  ' },
      groups: [
        {
          ...parityA.groups[0],
          ingredients: [
            ...parityA.groups[0].ingredients,
            { id: 'blank', raw: '   ', name: '', canonicalKey: '', scalable: false },
          ],
        },
        parityA.groups[1],
      ],
      variants: [...parityA.variants!].reverse(),
    });
    expect(snapshotsEqual(parityA, parityB)).toBe(true);
    expect(diffRecipeSnapshots(parityA, parityB).categories).toEqual(['Note']);
  });
});
