/**
 * Pure single-recipe `.mizerecipe` serializer and filename helper (zero IndexedDB dependencies).
 */
import { bytesToBase64 } from '$lib/sync/secret';
import type {
  ArchivePayload,
  ImageRecord,
  RecipeRecord,
  SerializedImageRecord,
} from '$lib/types';

export const RECIPE_FILE_EXT = '.mizerecipe';

/**
 * Convert a recipe title into a clean, safe `<slug>.mizerecipe` filename.
 */
export function makeRecipeFilename(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  return `${slug || 'recipe'}${RECIPE_FILE_EXT}`;
}

/**
 * Serialize a single recipe and its optional image into a `.mizerecipe` JSON payload
 * compatible with Mize's v1 archive importer (`readArchive`).
 */
export async function packSingleRecipe(
  recipe: RecipeRecord,
  image?: ImageRecord,
): Promise<string> {
  const { deletedAt: _ignoredDeleted, history: _ignoredHistory, ...cleanRecipe } =
    recipe;
  const images: SerializedImageRecord[] = [];

  if (image) {
    const bytes = new Uint8Array(await image.blob.arrayBuffer());
    images.push({
      hash: image.hash,
      base64: bytesToBase64(bytes),
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      byteLength: bytes.byteLength,
    });
  }

  const payload: ArchivePayload = {
    version: 1,
    recipes: [cleanRecipe],
    meals: [],
    images,
  };
  return JSON.stringify(payload);
}
