/**
 * Unified sync index, delta calculation, and validated `.recipebook` archive serialization.
 */
import type {
  ArchivePayload,
  ImageRecord,
  MealRecord,
  RecipeRecord,
  SerializedImageRecord,
  SyncIndex,
} from '$lib/types';
import { base64ToBytes, bytesToBase64 } from './secret';

const VERSION = 1;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidRecipe(value: unknown): value is RecipeRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    UUID_RE.test(value.id) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    typeof value.name === 'string' &&
    Array.isArray(value.groups) &&
    Array.isArray(value.equipment) &&
    isRecord(value.yield) &&
    typeof value.yield.min === 'number'
  );
}

function isValidMeal(value: unknown): value is MealRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    UUID_RE.test(value.id) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    typeof value.name === 'string' &&
    typeof value.isActive === 'boolean' &&
    Array.isArray(value.items) &&
    Array.isArray(value.checkedShopKeys)
  );
}

function isValidSerializedImage(value: unknown): value is SerializedImageRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.hash === 'string' &&
    value.hash.length > 0 &&
    typeof value.base64 === 'string' &&
    typeof value.mimeType === 'string' &&
    typeof value.width === 'number' &&
    typeof value.height === 'number'
  );
}

export function buildIndex(
  recipes: RecipeRecord[],
  meals: MealRecord[],
  imageHashes: string[],
): string {
  const idx: SyncIndex = {
    version: VERSION,
    recipes: Object.fromEntries(recipes.map((r) => [r.id, r.updatedAt])),
    meals: Object.fromEntries(meals.map((m) => [m.id, m.updatedAt])),
    images: imageHashes,
  };
  return JSON.stringify(idx);
}

export interface DeltaResult {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  missingImageHashes: string[];
}

export function computeDelta(
  recipes: RecipeRecord[],
  meals: MealRecord[],
  localImageHashes: string[],
  peerIndexText: string,
): DeltaResult {
  const peer: unknown = JSON.parse(peerIndexText);
  if (!isRecord(peer) || peer.version !== VERSION) {
    throw new TypeError('Invalid sync index');
  }
  const peerRecipes = isRecord(peer.recipes) ? peer.recipes : {};
  const peerMeals = isRecord(peer.meals) ? peer.meals : {};
  const peerImages = new Set(
    Array.isArray(peer.images)
      ? peer.images.filter((h): h is string => typeof h === 'string')
      : [],
  );

  const deltaRecipes = recipes.filter((r) => {
    const at = peerRecipes[r.id];
    return !(typeof at === 'number' && at >= r.updatedAt);
  });

  const deltaMeals = meals.filter((m) => {
    const at = peerMeals[m.id];
    return !(typeof at === 'number' && at >= m.updatedAt);
  });

  const localSet = new Set(localImageHashes);
  const referenced = new Set<string>();
  for (const r of recipes) {
    if (!r.deletedAt && r.imageHash && localSet.has(r.imageHash)) {
      referenced.add(r.imageHash);
    }
  }
  const missingImageHashes = [...referenced].filter((h) => !peerImages.has(h));

  return { recipes: deltaRecipes, meals: deltaMeals, missingImageHashes };
}

export async function packArchive(input: {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: ImageRecord[];
}): Promise<string> {
  const serializedImages: SerializedImageRecord[] = await Promise.all(
    input.images.map(async (img) => {
      const bytes = new Uint8Array(await img.blob.arrayBuffer());
      return {
        hash: img.hash,
        base64: bytesToBase64(bytes),
        mimeType: img.mimeType,
        width: img.width,
        height: img.height,
        byteLength: bytes.byteLength,
      };
    }),
  );

  const payload: ArchivePayload = {
    version: VERSION,
    recipes: input.recipes,
    meals: input.meals,
    images: serializedImages,
  };
  return JSON.stringify(payload);
}

export function readArchive(text: string): {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: ImageRecord[];
} {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || parsed.version !== VERSION) {
    throw new TypeError('Not a valid Mise recipebook archive');
  }

  const rawRecipes = Array.isArray(parsed.recipes) ? parsed.recipes : [];
  const rawMeals = Array.isArray(parsed.meals) ? parsed.meals : [];
  const rawImages = Array.isArray(parsed.images) ? parsed.images : [];

  const recipes = rawRecipes.filter(isValidRecipe);
  const meals = rawMeals.filter(isValidMeal);
  const images: ImageRecord[] = [];

  for (const entry of rawImages) {
    if (!isValidSerializedImage(entry)) continue;
    try {
      const bytes = base64ToBytes(entry.base64);
      images.push({
        hash: entry.hash,
        blob: new Blob([bytes], { type: entry.mimeType }),
        mimeType: entry.mimeType,
        width: entry.width,
        height: entry.height,
        byteLength: bytes.byteLength,
      });
    } catch {
      // Drop corrupt image payload without failing recipe import
    }
  }

  return { recipes, meals, images };
}
