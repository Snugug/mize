import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/db/client', async () => ({
  database: await import('$lib/db/operations'),
}));

import { resetDatabase } from '$lib/db/idb';
import * as ops from '$lib/db/operations';
import { parseIngredientBlock } from '$lib/nlp';
import { cookbook, loadCookbook } from '$lib/state/cookbook.svelte';
import {
  buildRecipeRecordForSave,
  fieldsFromSnapshot,
} from '$lib/state/recipe-editor-io';
import { RecipeEditorController } from '$lib/state/recipe-editor.svelte';
import type { ImageRecord, RecipeSnapshot } from '$lib/types';

beforeEach(async () => {
  await resetDatabase();
  cookbook.recipes = [];
  cookbook.meals = [];
  cookbook.draftKeys = [];
  cookbook.imageUrls = {};
  cookbook.ready = false;
  await loadCookbook();
});

describe('editor history & restore controller wiring', () => {
  it('fieldsFromSnapshot maps snapshot fields, preserves rating/favorite, and guards empty groups', () => {
    const snap: RecipeSnapshot = {
      name: 'Brioche',
      source: 'Bakery',
      yield: { min: 2, max: 3, unit: 'loaves' },
      difficulty: 'hard',
      equipment: ['Stand mixer', 'Loaf pan'],
      imageHash: 'hash-1',
      groups: [],
      variants: [
        {
          id: 'v-1',
          name: 'Cinnamon',
          overrides: {},
          skippedGroupIds: [],
          insertedGroups: [],
        },
      ],
    };

    const fields = fieldsFromSnapshot(snap, { rating: 5, favorite: true });
    expect(fields.name).toBe('Brioche');
    expect(fields.yieldInput).toBe('2–3 loaves');
    expect(fields.equipmentInput).toBe('Stand mixer, Loaf pan');
    expect(fields.rating).toBe(5);
    expect(fields.favorite).toBe(true);
    expect(fields.groups).toHaveLength(1);
    expect(fields.variants).toHaveLength(1);
  });

  it('buildRecipeRecordForSave preserves rawGroups[0].id when all groups are blank', () => {
    const firstId = 'keep-this-group-id';
    const rec = buildRecipeRecordForSave('r-1', {
      name: 'Title Only',
      source: '',
      yieldInput: '4 servings',
      difficulty: 'medium',
      equipmentInput: '',
      rating: 0,
      favorite: false,
      groups: [{ id: firstId, ingredients: [], procedure: '', times: {} }],
      variants: [],
    });
    expect(rec.groups).toHaveLength(1);
    expect(rec.groups[0].id).toBe(firstId);
  });

  it('commitSave forwards optional comment and restoreSnapshot verifies photo blobs and marks dirty', async () => {
    const img: ImageRecord = {
      hash: 'present-hash',
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      mimeType: 'image/webp',
      width: 20,
      height: 20,
      byteLength: 3,
    };
    await ops.putImage(img);

    const ctrl = new RecipeEditorController();
    ctrl.load(undefined);
    await new Promise((r) => setTimeout(r, 10));
    ctrl.name = 'Lemon Tart';
    ctrl.groups = [
      {
        id: 'g-1',
        title: 'Curd',
        ingredients: parseIngredientBlock('4 egg yolks\n1/2 cup lemon juice'),
        procedure: 'Whisk over low heat.',
        times: {},
      },
    ];
    ctrl.markDirty();

    const savedId = await ctrl.commitSave('First tangy batch');
    expect(savedId).toBeTruthy();

    const stored = await ops.getRecipe(savedId!);
    expect(stored?.history).toHaveLength(1);
    expect(stored?.history?.[0].comment).toBe('First tangy batch');

    // Restore snapshot with existing photo keeps imageHash
    const snapWithPhoto: RecipeSnapshot = {
      name: 'Lemon Tart Classic',
      source: '',
      yield: { min: 8, unit: 'slices' },
      difficulty: 'medium',
      equipment: [],
      imageHash: 'present-hash',
      groups: ctrl.groups,
    };
    await ctrl.restoreSnapshot(snapWithPhoto);
    expect(ctrl.name).toBe('Lemon Tart Classic');
    expect(ctrl.imageHash).toBe('present-hash');
    expect(ctrl.hasActiveDraft).toBe(true);
    expect(ctrl.hydrated).toBe(true);

    // Restore snapshot with missing photo blob clears imageHash so no dangling phantom hash is saved
    await ctrl.restoreSnapshot({ ...snapWithPhoto, imageHash: 'missing-hash' });
    expect(ctrl.imageHash).toBeUndefined();
  });
});
