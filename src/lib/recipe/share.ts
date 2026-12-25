/**
 * Single-recipe `.mizerecipe` bundler (JSON + base64-encoded image) and
 * Web Share API helper with automatic download fallback when file sharing is unavailable.
 */
import { database } from '$lib/db/client';
import type { ImportedRecipeFields } from '$lib/import/schema';
import { readArchive } from '$lib/sync/archive';
import { bytesToBase64 } from '$lib/sync/secret';
import type {
  ArchivePayload,
  ImageRecord,
  IngredientItem,
  RecipeRecord,
  RecipeVariant,
  RecipeVariantStepOverride,
  SerializedImageRecord,
} from '$lib/types';

export const RECIPE_FILE_EXT = '.mizerecipe';
const SHARE_MIMES = ['application/json', 'text/plain'] as const;

export type ShareRecipeOutcome = 'shared' | 'downloaded' | 'cancelled';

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
  const { deletedAt: _ignored, ...cleanRecipe } = recipe;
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

function cloneIngredientWithFreshIds(item: IngredientItem): IngredientItem {
  const cloned = structuredClone(item);
  cloned.id = crypto.randomUUID();
  if (cloned.alternatives) {
    cloned.alternatives = cloned.alternatives.map(cloneIngredientWithFreshIds);
  }
  return cloned;
}

function remapVariantsWithFreshIds(
  variants: readonly RecipeVariant[],
  baseGroupIdMap: ReadonlyMap<string, string>,
  lastRemappedBaseId: string | null,
): RecipeVariant[] {
  return variants.map((variant) => {
    const overrides: Record<string, RecipeVariantStepOverride> = {};
    for (const [oldBaseId, ov] of Object.entries(variant.overrides)) {
      const newBaseId = baseGroupIdMap.get(oldBaseId);
      if (!newBaseId) continue;
      overrides[newBaseId] = {
        ...structuredClone(ov),
        ingredients: ov.ingredients.map(cloneIngredientWithFreshIds),
      };
    }

    const skippedSet = new Set<string>();
    const skippedGroupIds: string[] = [];
    for (const oldBaseId of variant.skippedGroupIds) {
      const newBaseId = baseGroupIdMap.get(oldBaseId);
      if (!newBaseId || skippedSet.has(newBaseId)) continue;
      skippedSet.add(newBaseId);
      skippedGroupIds.push(newBaseId);
    }

    const insertedGroups = variant.insertedGroups.map((ins) => ({
      afterGroupId:
        ins.afterGroupId === null
          ? null
          : (baseGroupIdMap.get(ins.afterGroupId) ?? lastRemappedBaseId),
      group: {
        ...structuredClone(ins.group),
        id: crypto.randomUUID(),
        ingredients: ins.group.ingredients.map(cloneIngredientWithFreshIds),
      },
    }));

    return {
      id: crypto.randomUUID(),
      name: variant.name,
      ...(variant.equipment && variant.equipment.length > 0
        ? { equipment: [...variant.equipment] }
        : {}),
      overrides,
      skippedGroupIds,
      insertedGroups,
    };
  });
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

  const baseGroupIdMap = new Map<string, string>();
  const remappedGroups = recipe.groups.map((g) => {
    const newId = crypto.randomUUID();
    baseGroupIdMap.set(g.id, newId);
    return {
      ...structuredClone(g),
      id: newId,
      ingredients: g.ingredients.map(cloneIngredientWithFreshIds),
    };
  });

  const lastRemappedBaseId = remappedGroups.at(-1)?.id ?? null;
  const variants =
    recipe.variants && recipe.variants.length > 0
      ? remapVariantsWithFreshIds(
          recipe.variants,
          baseGroupIdMap,
          lastRemappedBaseId,
        )
      : undefined;

  return {
    fields: {
      name: recipe.name,
      source: recipe.source,
      yieldInput,
      difficulty: recipe.difficulty,
      equipmentInput: recipe.equipment.join(', '),
      groups: remappedGroups,
      ...(variants ? { variants } : {}),
    },
    ...(image ? { image } : {}),
  };
}
