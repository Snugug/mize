import { describe, expect, it } from 'vitest';
import { sha256HexSync } from '$lib/media/sha256';
import {
  buildIndex,
  computeDelta,
  packArchive,
  readArchive,
} from '$lib/sync/archive';
import type {
  CookSessionRecord,
  GroceryListRecord,
  ImageRecord,
  MealRecord,
  RecipeRecord,
} from '$lib/types';

const IMG_A_BYTES = new Uint8Array([10, 20, 30, 40]);
const IMG_A_HASH = sha256HexSync(IMG_A_BYTES);

const recipeA: RecipeRecord = {
  id: '00000000-0000-4000-8000-000000000001',
  updatedAt: 2000,
  name: 'Lobster Mac & Cheese',
  source: 'https://snugug.com/cookbook/lobster-mac-and-cheese/',
  yield: { min: 4, unit: 'portions' },
  difficulty: 'medium',
  equipment: ['Large pot', 'Baking dishes'],
  imageHash: IMG_A_HASH,
  rating: 5,
  favorite: true,
  groups: [],
};

const mealA: MealRecord = {
  id: '00000000-0000-4000-8000-000000000010',
  updatedAt: 3000,
  name: 'Friday Feast',
  items: [{ recipeId: recipeA.id, scale: 1, addedAt: 2500 }],
  checkedShopKeys: ['unsalted butter'],
};

const imgA: ImageRecord = {
  hash: IMG_A_HASH,
  blob: new Blob([IMG_A_BYTES], { type: 'image/webp' }),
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
      [IMG_A_HASH],
    );
    const delta = computeDelta([recipeA], [mealA], [IMG_A_HASH], peerIndex);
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
    expect(parsed.images[0].hash).toBe(IMG_A_HASH);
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

  it('includes grocery list in sync index, delta, and archive round-trip while staying v1 compatible', async () => {
    const grocery: GroceryListRecord = {
      id: 'global',
      updatedAt: 5000,
      recipes: [
        {
          recipeId: recipeA.id,
          scale: 1.5,
          addedAt: 4000,
          checkedShopKeys: ['unsalted butter'],
        },
      ],
      extraIngredients: [
        {
          id: 'extra-1',
          raw: '2 tbsp unsalted butter',
          amount: { min: 2 },
          unit: 'tbsp',
          name: 'unsalted butter',
          canonicalKey: 'unsalted butter',
          scalable: true,
        },
      ],
      extraCheckedShopKeys: ['unsalted butter'],
      manualItems: [
        { id: 'man-1', text: 'Paper towels', checked: false, addedAt: 4500 },
      ],
    };
    const mealWithInclude: MealRecord = {
      ...mealA,
      serveDate: '2026-11-26',
      serveTime: '18:00',
      includeInGroceryList: true,
      plan: { strategy: 'auto' },
      items: [
        {
          recipeId: recipeA.id,
          scale: 1,
          addedAt: 2500,
          checkedShopKeys: ['unsalted butter'],
        },
      ],
    };

    // Untouched updatedAt: 0 grocery is never emitted in delta or index
    const legacyPeerIndex = buildIndex([recipeA], [mealWithInclude], [IMG_A_HASH]);
    const zeroDelta = computeDelta(
      [recipeA],
      [mealWithInclude],
      [IMG_A_HASH],
      legacyPeerIndex,
      { id: 'global', updatedAt: 0, recipes: [], manualItems: [] },
    );
    expect(zeroDelta.grocery).toBeUndefined();

    // Legacy peer missing groceryUpdatedAt receives local grocery
    const toLegacyDelta = computeDelta(
      [recipeA],
      [mealWithInclude],
      [IMG_A_HASH],
      legacyPeerIndex,
      grocery,
    );
    expect(toLegacyDelta.grocery).toEqual(grocery);

    const samePeerIndex = buildIndex(
      [recipeA],
      [mealWithInclude],
      [IMG_A_HASH],
      grocery,
    );
    const noDelta = computeDelta(
      [recipeA],
      [mealWithInclude],
      [IMG_A_HASH],
      samePeerIndex,
      grocery,
    );
    expect(noDelta.grocery).toBeUndefined();

    const packed = await packArchive({
      recipes: [recipeA],
      meals: [mealWithInclude],
      images: [imgA],
      grocery,
    });
    const parsed = readArchive(packed);
    expect(parsed.grocery).toEqual(grocery);
    expect(parsed.meals[0].includeInGroceryList).toBe(true);
    expect(parsed.meals[0].serveDate).toBe('2026-11-26');
    expect(parsed.meals[0].plan).toEqual({ strategy: 'auto' });
    expect(parsed.meals[0].items[0].checkedShopKeys).toEqual([
      'unsalted butter',
    ]);

    // Legacy v1 archive without grocery still parses cleanly
    const legacy = readArchive(
      JSON.stringify({
        version: 1,
        recipes: [recipeA],
        meals: [mealA],
        images: [],
      }),
    );
    expect(legacy.grocery).toBeUndefined();

    // Malformed sub-entries in grocery and meals are sanitized without dropping valid fields
    const sanitized = readArchive(
      JSON.stringify({
        version: 1,
        recipes: [],
        meals: [
          {
            ...mealWithInclude,
            includeInGroceryList: 'yes',
            items: [
              {
                recipeId: recipeA.id,
                scale: 2,
                addedAt: 10,
                checkedShopKeys: ['salt', 99],
              },
              { recipeId: 'bad-id', scale: 1, addedAt: 1 },
            ],
          },
        ],
        images: [],
        grocery: {
          id: 'global',
          updatedAt: 6000,
          recipes: [
            { recipeId: 'bad-id', scale: 1, addedAt: 1, checkedShopKeys: [] },
            { recipeId: recipeA.id, scale: -2, addedAt: 1, checkedShopKeys: [] },
            {
              recipeId: recipeA.id,
              scale: 2,
              addedAt: 10,
              checkedShopKeys: ['salt', 42],
            },
          ],
          manualItems: [
            { id: '', text: 'ignored', checked: false, addedAt: 1 },
            { id: 'ok', text: '  Sponges  ', checked: true, addedAt: 2 },
          ],
        },
      }),
    );
    expect('includeInGroceryList' in sanitized.meals[0]).toBe(false);
    expect(sanitized.meals[0].serveDate).toBe('2026-11-26');
    expect(sanitized.meals[0].plan).toEqual({ strategy: 'auto' });
    expect(sanitized.meals[0].items).toEqual([
      {
        recipeId: recipeA.id,
        scale: 2,
        addedAt: 10,
        checkedShopKeys: ['salt'],
      },
    ]);
    expect(sanitized.grocery?.recipes).toEqual([
      {
        recipeId: recipeA.id,
        scale: 2,
        addedAt: 10,
        checkedShopKeys: ['salt'],
      },
    ]);
    expect(sanitized.grocery?.manualItems).toEqual([
      { id: 'ok', text: 'Sponges', checked: true, addedAt: 2 },
    ]);
  });

  it('returns an empty delta when peer index announces push-only mode', () => {
    const grocery: GroceryListRecord = {
      id: 'global',
      updatedAt: 5000,
      recipes: [],
      manualItems: [
        { id: 'man-1', text: 'Salt', checked: false, addedAt: 4500 },
      ],
    };
    const pushIndex = JSON.stringify({
      version: 1,
      mode: 'push',
      recipes: {},
      meals: {},
      images: [],
    });

    const delta = computeDelta(
      [recipeA],
      [mealA],
      [IMG_A_HASH],
      pushIndex,
      grocery,
    );
    expect(delta).toEqual({
      recipes: [],
      meals: [],
      missingImageHashes: [],
      grocery: undefined,
      sessions: [],
    });
  });

  it('includes cook and meal prep sessions in sync index, delta, and archive round-trip while staying v1 compatible', async () => {
    const mealSession: CookSessionRecord = {
      key: `meal:${mealA.id}:${recipeA.id}`,
      scale: 1,
      checkedIngredientIds: ['ing-1'],
      checkedGroupIds: ['g1:0', 'g1:1'],
      checkedShopKeys: [],
      updatedAt: 7000,
    };
    const recipeSession: CookSessionRecord = {
      key: `recipe:${recipeA.id}`,
      scale: 2,
      checkedIngredientIds: ['ing-2'],
      checkedGroupIds: ['g2:0'],
      checkedShopKeys: ['butter'],
      updatedAt: 4000,
    };

    // Legacy peer missing sessions in SyncIndex receives all local sessions
    const legacyPeerIndex = buildIndex([recipeA], [mealA], []);
    const toLegacy = computeDelta(
      [recipeA],
      [mealA],
      [],
      legacyPeerIndex,
      undefined,
      [mealSession, recipeSession],
    );
    expect(toLegacy.sessions).toEqual([mealSession, recipeSession]);

    // Peer with up-to-date recipeSession but older mealSession receives only mealSession
    const peerIndex = buildIndex(
      [recipeA],
      [mealA],
      [],
      undefined,
      [{ ...mealSession, updatedAt: 6000 }, recipeSession],
    );
    const delta = computeDelta(
      [recipeA],
      [mealA],
      [],
      peerIndex,
      undefined,
      [mealSession, recipeSession],
    );
    expect(delta.sessions).toEqual([mealSession]);

    // Archive round-trip preserves valid sessions and deduplicates/sanitizes invalid entries
    const packed = await packArchive({
      recipes: [recipeA],
      meals: [mealA],
      images: [],
      sessions: [mealSession, recipeSession],
    });
    const parsed = readArchive(packed);
    expect(parsed.sessions).toEqual([mealSession, recipeSession]);

    // Legacy v1 archive without sessions parses cleanly with empty sessions
    const legacy = readArchive(
      JSON.stringify({
        version: 1,
        recipes: [recipeA],
        meals: [mealA],
        images: [],
      }),
    );
    expect(legacy.sessions).toEqual([]);
  });

  it('always emits recipeHistory in buildIndex, converges history bidirectionally, and syncs historical imageHashes', () => {
    // Even with zero history, new builds emit recipeHistory: {} so peers distinguish new vs legacy builds
    const emptyPeerIdx = buildIndex([recipeA], [], ['hash1']);
    expect(JSON.parse(emptyPeerIdx).recipeHistory).toEqual({});

    const localWithHistory: RecipeRecord = {
      ...recipeA,
      updatedAt: 1000, // older updatedAt than peer!
      imageHash: 'hash-live',
      history: [
        {
          id: 'rev-a',
          savedAt: 1000,
          comment: 'Local offline edit',
          snapshot: {
            name: recipeA.name,
            source: recipeA.source,
            yield: recipeA.yield,
            difficulty: recipeA.difficulty,
            equipment: recipeA.equipment,
            imageHash: 'hash-historical',
            groups: [],
          },
        },
      ],
    };

    const peerNewerNoHistory = buildIndex(
      [{ ...recipeA, updatedAt: 2000 }],
      [],
      ['hash-live'],
    );
    const delta = computeDelta(
      [localWithHistory],
      [],
      ['hash-live', 'hash-historical'],
      peerNewerNoHistory,
    );
    expect(delta.recipes).toHaveLength(1);
    expect(delta.missingImageHashes).toContain('hash-historical');

    // Legacy v1 peer without recipeHistory falls back cleanly to LWW updatedAt
    const legacyPeerIdx = JSON.stringify({
      version: 1,
      recipes: { [recipeA.id]: 2000 },
      meals: {},
      images: ['hash-live'],
    });
    const legacyDelta = computeDelta(
      [localWithHistory],
      [],
      ['hash-live', 'hash-historical'],
      legacyPeerIdx,
    );
    expect(legacyDelta.recipes).toHaveLength(0);
  });
});
