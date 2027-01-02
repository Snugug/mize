import { describe, expect, it } from 'vitest';
import { sha256HexSync } from '$lib/media/sha256';
import { packSingleRecipe } from '$lib/recipe/pack';
import { readArchive } from '$lib/sync/archive';
import { isValidRecipe } from '$lib/sync/validate';
import type { ImageRecord } from '$lib/types';
import {
  buildRecipeRecord,
  createDraftFromImported,
} from '../../../apps/extension/src/panel/draft';

describe('extension recipe draft and record builder', () => {
  it('preserves stable draftId, advances updatedAt monotonically, passes isValidRecipe, and round-trips .mizerecipe', async () => {
    const draft = createDraftFromImported({
      name: 'Crispy Potatoes',
      source: 'https://example.com/potatoes',
      yieldInput: '4–6 servings',
      difficulty: 'easy',
      equipmentInput: 'Large roasting pan, Sheet pan',
      groups: [
        {
          id: '00000000-0000-4000-8000-000000000101',
          title: 'Parboil & Roast',
          ingredients: [
            {
              id: '00000000-0000-4000-8000-000000000201',
              raw: '2 lb Yukon Gold potatoes',
              amount: { min: 2 },
              unit: 'lb',
              name: 'Yukon Gold potatoes',
              canonicalKey: 'yukon gold potatoes',
              scalable: true,
            },
          ],
          procedure: 'Boil 10 minutes.\nRoast at 450F for 35 minutes.',
          times: {
            active: { minMinutes: 10 },
            inactive: { minMinutes: 35 },
          },
        },
      ],
    });

    const first = buildRecipeRecord(draft);
    expect(isValidRecipe(first.recipe)).toBe(true);
    expect('imageHash' in first.recipe).toBe(false);
    expect(first.recipe.yield).toEqual({ min: 4, max: 6, unit: 'servings' });
    expect(first.recipe.equipment).toEqual(['Roasting pan', 'Sheet pan']);

    // Rebuilding after an inline edit keeps the same id and bumps updatedAt monotonically
    const edited = { ...draft, name: 'Extra Crispy Potatoes', lastUpdatedAt: first.updatedAt };
    const imageBytes = new Uint8Array([9, 8, 7]);
    const imageHash = sha256HexSync(imageBytes);
    const image: ImageRecord = {
      hash: imageHash,
      blob: new Blob([imageBytes], { type: 'image/webp' }),
      mimeType: 'image/webp',
      width: 600,
      height: 400,
      byteLength: 3,
    };
    const second = buildRecipeRecord(edited, image.hash);
    expect(second.recipe.id).toBe(first.recipe.id);
    expect(second.recipe.updatedAt).toBeGreaterThan(first.recipe.updatedAt);
    expect(second.recipe.imageHash).toBe(imageHash);
    expect(isValidRecipe(second.recipe)).toBe(true);

    // Round-trip through Mize's single-recipe packer and archive reader
    const packed = await packSingleRecipe(second.recipe, image);
    const archive = readArchive(packed);
    expect(archive.recipes).toHaveLength(1);
    expect(archive.recipes[0].name).toBe('Extra Crispy Potatoes');
    expect(archive.recipes[0].id).toBe(first.recipe.id);
    expect(archive.images).toHaveLength(1);
    expect(archive.images[0].hash).toBe(imageHash);
  });
});
