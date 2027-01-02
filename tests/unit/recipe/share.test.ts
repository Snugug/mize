import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256HexSync } from '$lib/media/sha256';
import {
  makeRecipeFilename,
  packSingleRecipe,
  parseMizeRecipeFile,
  shareRecipeFile,
} from '$lib/recipe/share';
import { readArchive } from '$lib/sync/archive';
import type { ImageRecord, RecipeRecord } from '$lib/types';

vi.mock('$lib/db/client', () => ({
  database: {
    getImage: vi.fn(),
  },
}));

import { database } from '$lib/db/client';

const SAMPLE_IMAGE_BYTES = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const SAMPLE_IMAGE_HASH = sha256HexSync(SAMPLE_IMAGE_BYTES);

const SAMPLE_RECIPE: RecipeRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  updatedAt: 5000,
  name: "Pierre Franey's Creamed Spinach",
  source: 'https://cooking.nytimes.com/recipes/1154',
  yield: { min: 4, unit: 'servings' },
  difficulty: 'easy',
  equipment: ['Colander', 'Saucepan'],
  imageHash: SAMPLE_IMAGE_HASH,
  rating: 5,
  favorite: true,
  groups: [
    {
      id: 'g1',
      title: 'Prep Spinach',
      ingredients: [
        {
          id: 'i1',
          raw: '2 lb spinach',
          amount: { min: 2 },
          unit: 'lb',
          name: 'spinach',
          canonicalKey: 'spinach',
          scalable: true,
        },
      ],
      procedure: 'Blanch 2 minutes and purée.',
      times: { active: { minMinutes: 10 }, inactive: { minMinutes: 2 } },
    },
  ],
};

const SAMPLE_IMAGE: ImageRecord = {
  hash: SAMPLE_IMAGE_HASH,
  blob: new Blob([SAMPLE_IMAGE_BYTES], {
    type: 'image/png',
  }),
  mimeType: 'image/png',
  width: 200,
  height: 150,
  byteLength: 7,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('makeRecipeFilename', () => {
  it('slugifies titles cleanly into .mizerecipe filenames', () => {
    expect(makeRecipeFilename("Pierre Franey's Creamed Spinach")).toBe(
      'pierre-franeys-creamed-spinach.mizerecipe',
    );
    expect(makeRecipeFilename('Crème Brûlée (Classic)')).toBe(
      'creme-brulee-classic.mizerecipe',
    );
    expect(makeRecipeFilename('   !!!   ')).toBe('recipe.mizerecipe');
  });
});

describe('packSingleRecipe', () => {
  it('bundles recipe JSON and base64-encoded image compatible with readArchive', async () => {
    const packed = await packSingleRecipe(
      { ...SAMPLE_RECIPE, deletedAt: 9999 },
      SAMPLE_IMAGE,
    );
    const decoded = readArchive(packed);

    expect(decoded.recipes).toHaveLength(1);
    expect(decoded.recipes[0].name).toBe("Pierre Franey's Creamed Spinach");
    expect(decoded.recipes[0].deletedAt).toBeUndefined();
    expect(decoded.meals).toEqual([]);
    expect(decoded.images).toHaveLength(1);
    expect(decoded.images[0].hash).toBe(SAMPLE_IMAGE_HASH);
    expect(decoded.images[0].mimeType).toBe('image/png');
    expect(decoded.images[0].byteLength).toBe(7);
  });
});

describe('parseMizeRecipeFile', () => {
  it('parses a .mizerecipe file into editor fields and bundled image', async () => {
    const packed = await packSingleRecipe(SAMPLE_RECIPE, SAMPLE_IMAGE);
    const file = new File([packed], 'spinach.mizerecipe', {
      type: 'application/json',
    });

    const parsed = await parseMizeRecipeFile(file);
    expect(parsed.fields.name).toBe("Pierre Franey's Creamed Spinach");
    expect(parsed.fields.yieldInput).toBe('4 servings');
    expect(parsed.fields.equipmentInput).toBe('Colander, Saucepan');
    expect(parsed.fields.groups).toHaveLength(1);
    expect(parsed.fields.groups[0].id).not.toBe('g1');
    expect(parsed.image?.hash).toBe(SAMPLE_IMAGE_HASH);
  });

  it('rejects invalid files and multi-recipe archives clearly', async () => {
    const badFile = new File(['not json'], 'bad.mizerecipe');
    await expect(parseMizeRecipeFile(badFile)).rejects.toThrow(
      'Not a valid .mizerecipe file.',
    );

    const multiArchive = JSON.stringify({
      version: 1,
      recipes: [
        SAMPLE_RECIPE,
        { ...SAMPLE_RECIPE, id: '22222222-2222-4222-8222-222222222222' },
      ],
      meals: [],
      images: [],
    });
    const multiFile = new File([multiArchive], 'many.recipebook');
    await expect(parseMizeRecipeFile(multiFile)).rejects.toThrow(
      'multiple recipes',
    );
  });

  it('round-trips variants and optional steps while regenerating all IDs and pruning/re-anchoring orphans', async () => {
    const recipeWithVariants: RecipeRecord = {
      ...SAMPLE_RECIPE,
      groups: [
        {
          ...SAMPLE_RECIPE.groups[0],
          id: 'g-1',
          ingredients: [
            {
              ...SAMPLE_RECIPE.groups[0].ingredients[0],
              id: 'i-1',
              alternatives: [
                {
                  id: 'alt-1',
                  raw: '2 lb kale',
                  amount: { min: 2 },
                  unit: 'lb',
                  name: 'kale',
                  canonicalKey: 'kale',
                  scalable: true,
                },
              ],
            },
          ],
        },
        {
          id: 'g-2',
          title: 'Optional Garlic Oil',
          optional: true,
          ingredients: [
            {
              id: 'i-2',
              raw: '2 tbsp olive oil',
              amount: { min: 2 },
              unit: 'tbsp',
              name: 'olive oil',
              canonicalKey: 'olive oil',
              scalable: true,
            },
          ],
          procedure: 'Drizzle oil.',
          times: {},
        },
      ],
      variants: [
        {
          id: 'v-spicy',
          name: 'Spicy',
          equipment: ['Chili Mill'],
          overrides: {
            'g-1': {
              title: 'Prep Spicy Spinach',
              ingredients: [
                {
                  id: 'ov-i-1',
                  raw: '1 tsp chili flakes',
                  name: 'chili flakes',
                  canonicalKey: 'chili flakes',
                  scalable: true,
                  alternatives: [
                    {
                      id: 'ov-alt-1',
                      raw: '1 tsp aleppo pepper',
                      name: 'aleppo pepper',
                      canonicalKey: 'aleppo pepper',
                      scalable: true,
                    },
                  ],
                },
              ],
              procedure: 'Blanch with chili.',
              times: {},
              optional: true,
            },
            'g-orphan': {
              title: 'Orphan Override',
              ingredients: [],
              procedure: 'Should be dropped.',
              times: {},
            },
          },
          skippedGroupIds: ['g-2', 'g-orphan-skip'],
          insertedGroups: [
            {
              afterGroupId: null,
              group: {
                id: 'ins-lead',
                title: 'Toast Spices',
                ingredients: [
                  {
                    id: 'ins-i-1',
                    raw: '1 tsp cumin',
                    name: 'cumin',
                    canonicalKey: 'cumin',
                    scalable: true,
                  },
                ],
                procedure: 'Toast in dry pan.',
                times: {},
                optional: true,
              },
            },
            {
              afterGroupId: 'g-1',
              group: {
                id: 'ins-mid',
                title: 'Finish',
                ingredients: [],
                procedure: 'Stir.',
                times: {},
              },
            },
            {
              afterGroupId: 'g-missing-anchor',
              group: {
                id: 'ins-orphan-anchor',
                title: 'Re-anchored',
                ingredients: [],
                procedure: 'Serve.',
                times: {},
              },
            },
          ],
        },
      ],
    };

    const packed = await packSingleRecipe(recipeWithVariants);
    const file = new File([packed], 'spinach-variants.mizerecipe', {
      type: 'application/json',
    });

    const parsed = await parseMizeRecipeFile(file);
    const [newG1, newG2] = parsed.fields.groups;
    expect(newG1.id).not.toBe('g-1');
    expect(newG2.id).not.toBe('g-2');
    expect(newG2.optional).toBe(true);
    expect(newG1.ingredients[0].id).not.toBe('i-1');
    expect(newG1.ingredients[0].alternatives?.[0].id).not.toBe('alt-1');

    expect(parsed.fields.variants).toHaveLength(1);
    const v = parsed.fields.variants![0];
    expect(v.id).not.toBe('v-spicy');
    expect(v.name).toBe('Spicy');
    expect(v.equipment).toEqual(['Chili Mill']);

    // Overrides remapped to new base group ID and orphan dropped
    expect(Object.keys(v.overrides)).toEqual([newG1.id]);
    const ov = v.overrides[newG1.id];
    expect(ov.optional).toBe(true);
    expect(ov.ingredients[0].id).not.toBe('ov-i-1');
    expect(ov.ingredients[0].alternatives?.[0].id).not.toBe('ov-alt-1');

    // Skipped IDs remapped and orphan dropped
    expect(v.skippedGroupIds).toEqual([newG2.id]);

    // Inserted groups have fresh IDs and remapped / re-anchored afterGroupId
    expect(v.insertedGroups).toHaveLength(3);
    expect(v.insertedGroups[0].afterGroupId).toBeNull();
    expect(v.insertedGroups[0].group.id).not.toBe('ins-lead');
    expect(v.insertedGroups[0].group.optional).toBe(true);
    expect(v.insertedGroups[0].group.ingredients[0].id).not.toBe('ins-i-1');
    expect(v.insertedGroups[1].afterGroupId).toBe(newG1.id);
    expect(v.insertedGroups[1].group.id).not.toBe('ins-mid');
    // Orphaned non-null anchor re-anchored to last remapped base group
    expect(v.insertedGroups[2].afterGroupId).toBe(newG2.id);
    expect(v.insertedGroups[2].group.id).not.toBe('ins-orphan-anchor');
  });

  it('strips change history when packing a single .mizerecipe share file', async () => {
    const withHistory: RecipeRecord = {
      ...SAMPLE_RECIPE,
      history: [
        {
          id: 'rev-1',
          savedAt: 1000,
          comment: 'Private note',
          snapshot: {
            name: SAMPLE_RECIPE.name,
            source: SAMPLE_RECIPE.source,
            yield: SAMPLE_RECIPE.yield,
            difficulty: SAMPLE_RECIPE.difficulty,
            equipment: SAMPLE_RECIPE.equipment,
            groups: SAMPLE_RECIPE.groups,
          },
        },
      ],
    };
    const packed = await packSingleRecipe(withHistory, SAMPLE_IMAGE);
    const decoded = readArchive(packed);
    expect(decoded.recipes).toHaveLength(1);
    expect('history' in decoded.recipes[0]).toBe(false);
    expect(decoded.images).toHaveLength(1);
  });
});

describe('shareRecipeFile', () => {
  it('shares a .mizerecipe File via Web Share API when supported', async () => {
    vi.mocked(database.getImage).mockResolvedValueOnce(SAMPLE_IMAGE);

    const shareMock = vi.fn(async () => {});
    const canShareMock = vi.fn(() => true);
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: shareMock,
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: canShareMock,
    });

    const outcome = await shareRecipeFile(SAMPLE_RECIPE);
    expect(outcome).toBe('shared');
    expect(shareMock).toHaveBeenCalledTimes(1);

    const arg = (shareMock.mock.calls[0] as unknown as [ShareData])[0];
    expect(Object.keys(arg)).toEqual(['files']);
    expect(arg.title).toBeUndefined();
    expect(arg.text).toBeUndefined();
    expect(arg.url).toBeUndefined();
    expect(arg.files).toHaveLength(1);
    const sharedFile = arg.files![0];
    expect(sharedFile.name).toBe('pierre-franeys-creamed-spinach.mizerecipe');
    const decoded = readArchive(await sharedFile.text());
    expect(decoded.recipes[0].id).toBe(SAMPLE_RECIPE.id);
    expect(decoded.images[0].hash).toBe(SAMPLE_IMAGE_HASH);
  });

  it('returns cancelled without fallback download when user dismisses share sheet', async () => {
    vi.mocked(database.getImage).mockResolvedValueOnce(undefined);

    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn(() => true),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn(async () => {
        throw new DOMException('Cancelled', 'AbortError');
      }),
    });

    const outcome = await shareRecipeFile({ ...SAMPLE_RECIPE, imageHash: undefined });
    expect(outcome).toBe('cancelled');
  });
});
