import { describe, expect, it } from 'vitest';
import { sha256HexSync } from '$lib/media/sha256';
import { buildIndex, readArchive } from '$lib/sync/archive';
import type { ImageRecord, RecipeRecord } from '$lib/types';
import {
  buildPushIndex,
  buildSingleRecipeDelta,
  MIZE_ORIGIN,
} from '../../../apps/extension/src/sync/single-sync';

const SAMPLE_IMAGE_BYTES = new Uint8Array([1, 2, 3, 4]);
const SAMPLE_IMAGE: ImageRecord = {
  hash: sha256HexSync(SAMPLE_IMAGE_BYTES),
  blob: new Blob([SAMPLE_IMAGE_BYTES], { type: 'image/webp' }),
  mimeType: 'image/webp',
  width: 800,
  height: 600,
  byteLength: 4,
};

const SAMPLE_RECIPE: RecipeRecord = {
  id: '00000000-0000-4000-8000-000000000042',
  updatedAt: 1735140000000,
  name: 'Roast Carrots',
  source: 'https://example.com/roast-carrots',
  yield: { min: 4, unit: 'servings' },
  difficulty: 'easy',
  equipment: ['Baking sheet'],
  imageHash: SAMPLE_IMAGE.hash,
  rating: 0,
  favorite: false,
  groups: [],
};

describe('single-recipe push sync helpers', () => {
  it('targets https://mize.place exclusively', () => {
    expect(MIZE_ORIGIN).toBe('https://mize.place');
  });

  it('announces a push-only SyncIndex containing only the single recipe and image hash', () => {
    const raw = buildPushIndex(SAMPLE_RECIPE, SAMPLE_IMAGE);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed).toEqual({
      version: 1,
      mode: 'push',
      recipes: { [SAMPLE_RECIPE.id]: SAMPLE_RECIPE.updatedAt },
      meals: {},
      images: [SAMPLE_IMAGE.hash],
    });
  });

  it('packs only the single recipe + image when missing on peer, and skips image when peer already has it', async () => {
    const emptyPeer = buildIndex([], [], []);
    const payloadWithImage = await buildSingleRecipeDelta(
      SAMPLE_RECIPE,
      SAMPLE_IMAGE,
      emptyPeer,
    );
    const parsedWith = readArchive(payloadWithImage);
    expect(parsedWith.recipes).toHaveLength(1);
    expect(parsedWith.recipes[0].id).toBe(SAMPLE_RECIPE.id);
    expect(parsedWith.meals).toEqual([]);
    expect(parsedWith.images).toHaveLength(1);
    expect(parsedWith.images[0].hash).toBe(SAMPLE_IMAGE.hash);

    const peerWithImage = buildIndex([], [], [SAMPLE_IMAGE.hash]);
    const payloadWithoutImage = await buildSingleRecipeDelta(
      SAMPLE_RECIPE,
      SAMPLE_IMAGE,
      peerWithImage,
    );
    const parsedWithout = readArchive(payloadWithoutImage);
    expect(parsedWithout.recipes).toHaveLength(1);
    expect(parsedWithout.images).toEqual([]);

    await expect(
      buildSingleRecipeDelta(SAMPLE_RECIPE, SAMPLE_IMAGE, '{"version":99}'),
    ).rejects.toThrow();
  });
});
