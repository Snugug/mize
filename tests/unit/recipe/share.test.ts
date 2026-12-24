import { afterEach, describe, expect, it, vi } from 'vitest';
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

const SAMPLE_RECIPE: RecipeRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  updatedAt: 5000,
  name: "Pierre Franey's Creamed Spinach",
  source: 'https://cooking.nytimes.com/recipes/1154',
  yield: { min: 4, unit: 'servings' },
  difficulty: 'easy',
  equipment: ['Colander', 'Saucepan'],
  imageHash: 'deadbeef',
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
  hash: 'deadbeef',
  blob: new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], {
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
    expect(decoded.images[0].hash).toBe('deadbeef');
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
    expect(parsed.image?.hash).toBe('deadbeef');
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
    expect(arg.title).toBe(SAMPLE_RECIPE.name);
    expect(arg.files).toHaveLength(1);
    const sharedFile = arg.files![0];
    expect(sharedFile.name).toBe('pierre-franeys-creamed-spinach.mizerecipe');
    const decoded = readArchive(await sharedFile.text());
    expect(decoded.recipes[0].id).toBe(SAMPLE_RECIPE.id);
    expect(decoded.images[0].hash).toBe('deadbeef');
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
