import { describe, expect, it } from 'vitest';
import {
  buildIndex,
  computeDelta,
  packArchive,
  readArchive,
} from '$lib/sync/archive';
import type { ImageRecord, MealRecord, RecipeRecord } from '$lib/types';

const recipeA: RecipeRecord = {
  id: '00000000-0000-4000-8000-000000000001',
  updatedAt: 2000,
  name: 'Lobster Mac & Cheese',
  source: 'https://snugug.com/cookbook/lobster-mac-and-cheese/',
  yield: { min: 4, unit: 'portions' },
  difficulty: 'medium',
  equipment: ['Large pot', 'Baking dishes'],
  imageHash: 'hash1',
  rating: 5,
  favorite: true,
  groups: [],
};

const mealA: MealRecord = {
  id: '00000000-0000-4000-8000-000000000010',
  updatedAt: 3000,
  name: 'Friday Feast',
  isActive: true,
  items: [{ recipeId: recipeA.id, scale: 1, addedAt: 2500 }],
  checkedShopKeys: ['unsalted butter'],
};

const imgA: ImageRecord = {
  hash: 'hash1',
  blob: new Blob([new Uint8Array([10, 20, 30, 40])], { type: 'image/webp' }),
  mimeType: 'image/webp',
  width: 640,
  height: 480,
  byteLength: 4,
};

describe('sync index, delta filtering, and archive round-trip', () => {
  it('computes delta excluding records and images peer already holds at >= updatedAt', () => {
    const peerIndex = buildIndex(
      [{ ...recipeA, updatedAt: 2000 }],
      [{ ...mealA, updatedAt: 1000 }],
      ['hash1'],
    );
    const delta = computeDelta([recipeA], [mealA], ['hash1'], peerIndex);
    expect(delta.recipes).toHaveLength(0);
    expect(delta.meals).toHaveLength(1);
    expect(delta.missingImageHashes).toEqual([]);
  });

  it('packs and validates archive with base64-encoded image round-trip', async () => {
    const json = await packArchive({
      recipes: [recipeA],
      meals: [mealA],
      images: [imgA],
    });
    const parsed = readArchive(json);
    expect(parsed.recipes).toHaveLength(1);
    expect(parsed.recipes[0].name).toBe('Lobster Mac & Cheese');
    expect(parsed.meals).toHaveLength(1);
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images[0].hash).toBe('hash1');
    const bytes = new Uint8Array(await parsed.images[0].blob.arrayBuffer());
    expect([...bytes]).toEqual([10, 20, 30, 40]);
  });

  it('rejects non-archive payloads and drops malformed records', () => {
    expect(() => readArchive('{"version":99}')).toThrow();
    const partial = readArchive(
      JSON.stringify({
        version: 1,
        recipes: [recipeA, { id: 'not-a-uuid', name: 123 }],
        meals: [],
        images: [],
      }),
    );
    expect(partial.recipes).toHaveLength(1);
  });
});
