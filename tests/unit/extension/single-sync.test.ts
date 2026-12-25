import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildIndex, readArchive } from '$lib/sync/archive';
import type { ImageRecord, RecipeRecord } from '$lib/types';
import {
  DEFAULT_MIZE_ORIGIN,
  loadMizeOrigin,
  normalizeMizeOrigin,
  saveMizeOrigin,
} from '../../../extension/src/sync/settings';
import {
  buildPushIndex,
  buildSingleRecipeDelta,
} from '../../../extension/src/sync/single-sync';

const SAMPLE_IMAGE: ImageRecord = {
  hash: 'img-hash-123',
  blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' }),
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

describe('Mize origin settings', () => {
  const originalChrome = globalThis.chrome;

  afterEach(() => {
    globalThis.chrome = originalChrome;
  });

  it('normalizes valid https and localhost origins and rejects unsafe URLs', () => {
    expect(DEFAULT_MIZE_ORIGIN).toBe('https://mize.place');
    expect(normalizeMizeOrigin('https://mize.place/sync/ABCD')).toBe(
      'https://mize.place',
    );
    expect(normalizeMizeOrigin('https://mize-en-place.web.app/')).toBe(
      'https://mize-en-place.web.app',
    );
    expect(normalizeMizeOrigin('http://localhost:5173/')).toBe(
      'http://localhost:5173',
    );
    expect(normalizeMizeOrigin('http://127.0.0.1:4173/foo')).toBe(
      'http://127.0.0.1:4173',
    );
    expect(normalizeMizeOrigin('http://example.com')).toBeNull();
    expect(normalizeMizeOrigin('javascript:alert(1)')).toBeNull();
    expect(normalizeMizeOrigin('')).toBeNull();
  });

  it('loads and persists mizeOrigin in chrome.storage.local with safe default fallback', async () => {
    const store: Record<string, unknown> = {};
    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn(async () => ({ ...store })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(store, items);
          }),
          remove: vi.fn(async () => {}),
        },
      },
    } as unknown as typeof chrome;

    expect(await loadMizeOrigin()).toBe('https://mize.place');
    const saved = await saveMizeOrigin('http://localhost:5173/some/path');
    expect(saved).toBe('http://localhost:5173');
    expect(await loadMizeOrigin()).toBe('http://localhost:5173');

    globalThis.chrome = undefined as unknown as typeof chrome;
    expect(await loadMizeOrigin()).toBe('https://mize.place');
  });
});

describe('single-recipe push sync helpers', () => {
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
