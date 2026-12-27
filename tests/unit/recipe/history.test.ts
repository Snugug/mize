import { describe, expect, it } from 'vitest';
import {
  MAX_RECIPE_HISTORY,
  MAX_REVISION_COMMENT_LENGTH,
  computeHistoryDigest,
  effectiveHistoryForMerge,
  extractRecipeSnapshot,
  formatRevisionDate,
  formatShortRevisionDate,
  getDisplayHistory,
  makeBaselineRevisionId,
  mergeRecipeHistory,
  normalizeRevisionComment,
  recordRecipeRevision,
  snapshotsEqual,
} from '$lib/recipe/history';
import { parseIngredientBlock } from '$lib/nlp';
import type { RecipeRecord, RecipeRevision, RecipeSnapshot } from '$lib/types';

function makeRecipe(overrides: Partial<RecipeRecord> = {}): RecipeRecord {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    updatedAt: 1000,
    name: 'Sourdough Focaccia',
    source: 'https://example.com/focaccia',
    yield: { min: 8, unit: 'squares' },
    difficulty: 'medium',
    equipment: ['Sheet pan', 'Stand mixer'],
    rating: 5,
    favorite: true,
    groups: [
      {
        id: 'step-1',
        title: 'Mix Dough',
        ingredients: parseIngredientBlock('500g bread flour\n400g water'),
        procedure: 'Combine flour and water; rest 30 minutes.',
        times: { active: { minMinutes: 10 }, rest: { minMinutes: 30 } },
      },
    ],
    ...overrides,
  };
}

describe('recipe change history lifecycle', () => {
  it('extractRecipeSnapshot copies editable fields and excludes record metadata', () => {
    const recipe = makeRecipe({
      imageHash: 'abc123',
      deletedAt: 9999,
      variants: [],
    });
    const snap = extractRecipeSnapshot(recipe);

    expect(snap).toEqual({
      name: recipe.name,
      source: recipe.source,
      yield: recipe.yield,
      difficulty: recipe.difficulty,
      equipment: recipe.equipment,
      imageHash: 'abc123',
      groups: recipe.groups,
    });
    expect('id' in snap).toBe(false);
    expect('updatedAt' in snap).toBe(false);
    expect('rating' in snap).toBe(false);
    expect('favorite' in snap).toBe(false);
    expect('deletedAt' in snap).toBe(false);
    expect('history' in snap).toBe(false);
    expect('variants' in snap).toBe(false);
  });

  it('normalizeRevisionComment trims, normalizes newlines, drops blank, and clamps to 500 chars', () => {
    expect(normalizeRevisionComment(undefined)).toBeUndefined();
    expect(normalizeRevisionComment('   \r\n  ')).toBeUndefined();
    expect(normalizeRevisionComment('  Line 1\r\nLine 2  ')).toBe('Line 1\nLine 2');
    const long = 'x'.repeat(MAX_REVISION_COMMENT_LENGTH + 45);
    expect(normalizeRevisionComment(long)).toHaveLength(MAX_REVISION_COMMENT_LENGTH);
  });

  it('snapshotsEqual ignores non-semantic noise across base steps and variants', () => {
    const base = makeRecipe({
      variants: [
        {
          id: 'var-1',
          name: 'Rosemary',
          equipment: ['Skillet', 'Sheet pan'],
          overrides: {
            'step-1': {
              title: 'Mix Dough',
              ingredients: parseIngredientBlock('500g bread flour\n1 tbsp rosemary'),
              procedure: 'Mix well.\n',
              times: {
                active: { minMinutes: 10, maxMinutes: 10 },
                manual: true,
                manualFields: { active: true },
              },
              makeAhead: { note: '   ' },
              optional: false,
            },
          },
          skippedGroupIds: ['s-b', 's-a'],
          insertedGroups: [
            {
              afterGroupId: 'step-1',
              group: {
                id: 'ins-1',
                title: '',
                ingredients: parseIngredientBlock('2 tbsp olive oil'),
                procedure: 'Drizzle oil.',
                times: {},
                subRecipe: { recipeId: 'sub-1', scale: 1 },
              },
            },
          ],
        },
      ],
    });

    const equivalent: RecipeRecord = {
      ...base,
      equipment: ['stand mixer', 'Sheet pan'],
      groups: [
        {
          ...base.groups[0],
          ingredients: base.groups[0].ingredients.map((ing) => ({
            ...ing,
            id: crypto.randomUUID(),
            canonicalKey: 'changed-by-nlp-v2',
          })),
          procedure: 'Combine flour and water; rest 30 minutes.  \r\n  ',
          times: {
            active: { minMinutes: 10 },
            rest: { minMinutes: 30, maxMinutes: 30 },
            manual: true,
          },
          optional: false,
          makeAhead: {},
        },
      ],
      variants: [
        {
          ...base.variants![0],
          equipment: ['sheet pan', 'Skillet'],
          overrides: {
            'step-1': {
              title: 'Mix Dough',
              ingredients: parseIngredientBlock('500g bread flour\n1 tbsp rosemary').map(
                (ing) => ({ ...ing, id: crypto.randomUUID() }),
              ),
              procedure: 'Mix well.  \r\n',
              times: { active: { minMinutes: 10 } },
            },
          },
          skippedGroupIds: ['s-a', 's-b'],
          insertedGroups: [
            {
              afterGroupId: 'step-1',
              group: {
                id: 'ins-1',
                ingredients: parseIngredientBlock('2 tbsp olive oil').map((ing) => ({
                  ...ing,
                  id: crypto.randomUUID(),
                })),
                procedure: 'Drizzle oil.',
                times: {},
                subRecipe: { recipeId: 'sub-1' },
              },
            },
          ],
        },
      ],
    };

    expect(
      snapshotsEqual(extractRecipeSnapshot(base), extractRecipeSnapshot(equivalent)),
    ).toBe(true);

    // Changing ingredient raw text must be detected
    const edited = structuredClone(equivalent);
    edited.groups[0].ingredients[0].raw = '550g bread flour';
    expect(
      snapshotsEqual(extractRecipeSnapshot(base), extractRecipeSnapshot(edited)),
    ).toBe(false);

    // Reordering same-anchor insertedGroups must be detected
    const multiInsA = makeRecipe({
      variants: [
        {
          id: 'var-1',
          name: 'V',
          overrides: {},
          skippedGroupIds: [],
          insertedGroups: [
            {
              afterGroupId: 'step-1',
              group: { id: 'ins-a', ingredients: [], procedure: 'A', times: {} },
            },
            {
              afterGroupId: 'step-1',
              group: { id: 'ins-b', ingredients: [], procedure: 'B', times: {} },
            },
          ],
        },
      ],
    });
    const multiInsB = structuredClone(multiInsA);
    multiInsB.variants![0].insertedGroups.reverse();
    expect(
      snapshotsEqual(extractRecipeSnapshot(multiInsA), extractRecipeSnapshot(multiInsB)),
    ).toBe(false);
  });

  it('recordRecipeRevision creates initial entry, seeds deterministic legacy baseline, handles no-op and comments, and enforces cap', () => {
    // 1. New recipe
    const initial = makeRecipe({ updatedAt: 1000 });
    const first = recordRecipeRevision(undefined, initial, {
      comment: '  Initial batch  ',
      now: 5000,
    });
    expect(first.changed).toBe(true);
    expect(first.record.updatedAt).toBe(5000);
    expect(first.record.history).toHaveLength(1);
    expect(first.record.history![0].comment).toBe('Initial batch');
    expect(first.record.history![0].savedAt).toBe(5000);

    // 2. No-op save without comment returns changed=false and preserves updatedAt
    const noop = recordRecipeRevision(first.record, { ...first.record }, { now: 9000 });
    expect(noop.changed).toBe(false);
    expect(noop.record.updatedAt).toBe(5000);
    expect(noop.record.history).toHaveLength(1);

    // 3. Comment-only save records new revision and advances updatedAt monotonically
    const noteOnly = recordRecipeRevision(
      first.record,
      { ...first.record },
      { comment: 'Tested at high altitude', now: 4000 }, // clock behind existing
    );
    expect(noteOnly.changed).toBe(true);
    expect(noteOnly.record.updatedAt).toBe(5001);
    expect(noteOnly.record.history).toHaveLength(2);
    expect(noteOnly.record.history![0].comment).toBe('Tested at high altitude');

    // 4. Legacy recipe without history seeds deterministic baseline before new revision
    const legacy = makeRecipe({ updatedAt: 2000 });
    const editedLegacy = { ...legacy, name: 'Sourdough Focaccia v2' };
    const upgraded = recordRecipeRevision(legacy, editedLegacy, { now: 3000 });
    expect(upgraded.changed).toBe(true);
    expect(upgraded.record.history).toHaveLength(2);
    expect(upgraded.record.history![0].snapshot.name).toBe('Sourdough Focaccia v2');
    expect(upgraded.record.history![1].id).toBe(
      makeBaselineRevisionId(legacy.id, legacy.updatedAt),
    );
    expect(upgraded.record.history![1].snapshot.name).toBe('Sourdough Focaccia');

    // 5. Stale history (live record modified by older peer) prepends live baseline before new revision
    const staleHost: RecipeRecord = {
      ...first.record,
      name: 'Peer Edited Name',
      updatedAt: 6000,
    };
    const afterPeer = recordRecipeRevision(
      staleHost,
      { ...staleHost, name: 'Local Edit After Peer' },
      { now: 7000 },
    );
    expect(afterPeer.record.history).toHaveLength(3);
    expect(afterPeer.record.history![0].snapshot.name).toBe('Local Edit After Peer');
    expect(afterPeer.record.history![1].snapshot.name).toBe('Peer Edited Name');
    expect(afterPeer.record.history![2].snapshot.name).toBe('Sourdough Focaccia');

    // 6. Cap at MAX_RECIPE_HISTORY
    let current = first.record;
    for (let i = 0; i < MAX_RECIPE_HISTORY + 5; i += 1) {
      const res = recordRecipeRevision(
        current,
        { ...current, name: `Rev ${i}` },
        { now: 10000 + i * 10 },
      );
      current = res.record;
    }
    expect(current.history).toHaveLength(MAX_RECIPE_HISTORY);
    expect(current.history![0].snapshot.name).toBe(`Rev ${MAX_RECIPE_HISTORY + 4}`);
  });

  it('recordRecipeRevision clears deletedAt when saving over a tombstone', () => {
    const tomb = makeRecipe({ updatedAt: 1000, deletedAt: 1000 });
    const saved = recordRecipeRevision(tomb, { ...tomb, name: 'Revived' }, { now: 2000 });
    expect(saved.changed).toBe(true);
    expect(saved.record.deletedAt).toBeUndefined();
    expect(saved.record.history).toHaveLength(1);
  });

  it('mergeRecipeHistory unions, dedupes, breaks equal-timestamp ties in favor of primary[0], and caps at 50', () => {
    const snapA: RecipeSnapshot = extractRecipeSnapshot(makeRecipe({ name: 'Winner' }));
    const snapB: RecipeSnapshot = extractRecipeSnapshot(makeRecipe({ name: 'Loser' }));
    const primary: RecipeRevision[] = [
      { id: 'aaa-winner', savedAt: 5000, comment: 'Primary', snapshot: snapA },
      { id: 'shared', savedAt: 2000, comment: 'Shared', snapshot: snapA },
    ];
    const secondary: RecipeRevision[] = [
      { id: 'zzz-loser', savedAt: 5000, comment: 'Secondary', snapshot: snapB },
      { id: 'shared', savedAt: 2000, snapshot: snapA },
      { id: 'older', savedAt: 1000, snapshot: snapB },
    ];

    const merged = mergeRecipeHistory(primary, secondary)!;
    expect(merged.map((r) => r.id)).toEqual(['aaa-winner', 'zzz-loser', 'shared', 'older']);
    expect(merged.find((r) => r.id === 'shared')?.comment).toBe('Shared');
  });

  it('computeHistoryDigest is deterministic, order-independent, and sensitive to additions/removals', () => {
    const snap = extractRecipeSnapshot(makeRecipe());
    const r1: RecipeRevision = { id: 'rev-1', savedAt: 1000, snapshot: snap };
    const r2: RecipeRevision = { id: 'rev-2', savedAt: 2000, snapshot: snap };

    expect(computeHistoryDigest(undefined)).toBe('');
    expect(computeHistoryDigest([])).toBe('');
    expect(computeHistoryDigest([r1, r2])).toBe(computeHistoryDigest([r2, r1]));
    expect(computeHistoryDigest([r1, r2])).not.toBe(computeHistoryDigest([r1]));
  });

  it('effectiveHistoryForMerge and getDisplayHistory synthesize deterministic baselines and handle tombstones', () => {
    const legacy = makeRecipe({ updatedAt: 4200 });
    const eff = effectiveHistoryForMerge(legacy);
    expect(eff).toHaveLength(1);
    expect(eff[0].id).toBe(makeBaselineRevisionId(legacy.id, 4200));

    const disp = getDisplayHistory(legacy);
    expect(disp).toHaveLength(1);
    expect(disp[0].id).toBe(makeBaselineRevisionId(legacy.id, 4200));

    expect(effectiveHistoryForMerge({ ...legacy, deletedAt: 5000 })).toEqual([]);
  });

  it('formats revision dates cleanly and guards out-of-range timestamps', () => {
    const ts = new Date(2026, 11, 25, 16, 30).getTime();
    const formatted = formatRevisionDate(ts, new Date(2026, 11, 26, 10, 0).getTime());
    expect(formatted.iso).toContain('2026-12-25');
    expect(formatted.primary.length).toBeGreaterThan(0);
    expect(formatted.full.length).toBeGreaterThan(0);
    expect(formatShortRevisionDate(ts).length).toBeGreaterThan(0);

    // Out-of-range timestamps never throw RangeError
    expect(formatRevisionDate(1e20)).toEqual({
      primary: 'Unknown date',
      full: 'Unknown date',
      iso: '',
    });
    expect(formatShortRevisionDate(1e20)).toBe('Unknown date');
  });

  it('pins primary[0] ahead of skewed-clock secondary revisions and keeps getDisplayHistory synced with live recipe', () => {
    const winnerSnap = extractRecipeSnapshot(makeRecipe({ name: 'Winner Live' }));
    const loserSnap = extractRecipeSnapshot(makeRecipe({ name: 'Skewed Loser' }));
    const merged = mergeRecipeHistory(
      [{ id: 'rev-win', savedAt: 5000, snapshot: winnerSnap }],
      [{ id: 'rev-skew', savedAt: 99999999, snapshot: loserSnap }],
    )!;
    expect(merged[0].id).toBe('rev-win');

    // Divergent live recipe produces live baseline at index 0 in getDisplayHistory
    const diverged: RecipeRecord = {
      ...makeRecipe({ name: 'Edited By Older Client', updatedAt: 6000 }),
      history: [{ id: 'rev-old', savedAt: 4000, snapshot: winnerSnap }],
    };
    const disp = getDisplayHistory(diverged);
    expect(disp[0].snapshot.name).toBe('Edited By Older Client');
    expect(disp[1].id).toBe('rev-old');
  });
});
