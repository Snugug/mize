/**
 * Single-recipe `.mizerecipe` bundler (JSON + base64-encoded image) and
 * Web Share API helper with automatic download fallback when file sharing is unavailable.
 */
import { database } from '$lib/db/client';
import type { ImportedRecipeFields } from '$lib/import/schema';
import { readArchive } from '$lib/sync/archive';
import type { ImageRecord, RecipeRecord } from '$lib/types';
import {
  makeRecipeFilename,
  packSingleRecipe,
  RECIPE_FILE_EXT,
} from './pack';

export { makeRecipeFilename, packSingleRecipe, RECIPE_FILE_EXT };
const SHARE_MIMES = ['application/json', 'text/plain'] as const;

export type ShareRecipeOutcome = 'shared' | 'downloaded' | 'cancelled';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pickShareableFile(json: string, filename: string): File | null {
  if (
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return null;
  }

  for (const mime of SHARE_MIMES) {
    const file = new File([json], filename, { type: mime });
    if (navigator.canShare({ files: [file] })) {
      return file;
    }
  }
  return null;
}

/**
 * Bundle a recipe (with its encoded photo, if any) into a `.mizerecipe` file and
 * share via the Web Share API, falling back to a direct file download when unsupported.
 */
export async function shareRecipeFile(
  recipe: RecipeRecord,
): Promise<ShareRecipeOutcome> {
  const image = recipe.imageHash
    ? await database.getImage(recipe.imageHash)
    : undefined;
  const json = await packSingleRecipe(recipe, image);
  const filename = makeRecipeFilename(recipe.name);

  const shareFile = pickShareableFile(json, filename);
  if (shareFile) {
    try {
      await navigator.share({
        files: [shareFile],
        title: recipe.name,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  triggerDownload(
    new Blob([json], { type: 'application/json' }),
    filename,
  );
  return 'downloaded';
}

export interface ParsedMizeRecipe {
  fields: ImportedRecipeFields;
  image?: ImageRecord;
}

/**
 * Parse a shared `.mizerecipe` (or single-recipe `.recipebook`) file into editor fields
 * plus its bundled ImageRecord if present.
 */
export async function parseMizeRecipeFile(file: File): Promise<ParsedMizeRecipe> {
  let archive;
  try {
    archive = readArchive(await file.text());
  } catch {
    throw new Error('Not a valid .mizerecipe file.');
  }

  const liveRecipes = archive.recipes.filter((r) => !r.deletedAt);
  if (liveRecipes.length === 0) {
    throw new Error('No recipe found in that file.');
  }
  if (liveRecipes.length > 1) {
    throw new Error(
      'That file contains multiple recipes. Use Sync & Backup to import a full cookbook.',
    );
  }

  const recipe = liveRecipes[0];
  const yieldInput =
    recipe.yield.max !== undefined
      ? `${recipe.yield.min}–${recipe.yield.max} ${recipe.yield.unit}`
      : `${recipe.yield.min} ${recipe.yield.unit}`;

  const image = recipe.imageHash
    ? archive.images.find((img) => img.hash === recipe.imageHash)
    : undefined;

  return {
    fields: {
      name: recipe.name,
      source: recipe.source,
      yieldInput,
      difficulty: recipe.difficulty,
      equipmentInput: recipe.equipment.join(', '),
      groups: recipe.groups.map((g) => ({
        ...structuredClone(g),
        id: crypto.randomUUID(),
        ingredients: g.ingredients.map((item) => ({
          ...structuredClone(item),
          id: crypto.randomUUID(),
        })),
      })),
    },
    ...(image ? { image } : {}),
  };
}
