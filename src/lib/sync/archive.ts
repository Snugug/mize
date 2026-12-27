/**
 * Unified sync index, delta calculation, and validated `.recipebook` archive serialization.
 */
import { computeHistoryDigest } from '$lib/recipe/history';
import type {
  ArchivePayload,
  CookSessionRecord,
  GroceryListRecord,
  ImageRecord,
  MealRecord,
  RecipeRecord,
  SerializedImageRecord,
  SyncIndex,
} from '$lib/types';
import { base64ToBytes, bytesToBase64 } from './secret';
import {
  isRecord,
  isValidSerializedImage,
  sanitizeGroceryList,
  sanitizeMeal,
  sanitizeRecipe,
  sanitizeSessionList,
} from './validate';

const VERSION = 1;

export function buildIndex(
  recipes: RecipeRecord[],
  meals: MealRecord[],
  imageHashes: string[],
  grocery?: GroceryListRecord,
  sessions: CookSessionRecord[] = [],
): string {
  const recipeHistory: Record<string, string> = {};
  for (const r of recipes) {
    if (!r.deletedAt && r.history && r.history.length > 0) {
      recipeHistory[r.id] = computeHistoryDigest(r.history);
    }
  }
  const idx: SyncIndex = {
    version: VERSION,
    recipes: Object.fromEntries(recipes.map((r) => [r.id, r.updatedAt])),
    recipeHistory,
    meals: Object.fromEntries(meals.map((m) => [m.id, m.updatedAt])),
    images: imageHashes,
  };
  if (grocery && grocery.updatedAt > 0) {
    idx.groceryUpdatedAt = grocery.updatedAt;
  }
  const liveSessions = sessions.filter((s) => s.updatedAt > 0);
  if (liveSessions.length > 0) {
    idx.sessions = Object.fromEntries(
      liveSessions.map((s) => [s.key, s.updatedAt]),
    );
  }
  return JSON.stringify(idx);
}

export interface DeltaResult {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  missingImageHashes: string[];
  grocery?: GroceryListRecord;
  sessions: CookSessionRecord[];
}

export function computeDelta(
  recipes: RecipeRecord[],
  meals: MealRecord[],
  localImageHashes: string[],
  peerIndexText: string,
  grocery?: GroceryListRecord,
  sessions: CookSessionRecord[] = [],
): DeltaResult {
  const peer: unknown = JSON.parse(peerIndexText);
  if (!isRecord(peer) || peer.version !== VERSION) {
    throw new TypeError('Invalid sync index');
  }
  if (peer.mode === 'push') {
    return {
      recipes: [],
      meals: [],
      missingImageHashes: [],
      grocery: undefined,
      sessions: [],
    };
  }
  const peerRecipes = isRecord(peer.recipes) ? peer.recipes : {};
  const peerHistory = isRecord(peer.recipeHistory) ? peer.recipeHistory : undefined;
  const peerMeals = isRecord(peer.meals) ? peer.meals : {};
  const peerSessions = isRecord(peer.sessions) ? peer.sessions : {};
  const peerImages = new Set(
    Array.isArray(peer.images)
      ? peer.images.filter((h): h is string => typeof h === 'string')
      : [],
  );

  const deltaRecipes = recipes.filter((r) => {
    const at = Object.hasOwn(peerRecipes, r.id) ? peerRecipes[r.id] : undefined;
    if (!(typeof at === 'number' && at >= r.updatedAt)) return true;
    if (
      !r.deletedAt &&
      peerHistory !== undefined &&
      r.history &&
      r.history.length > 0
    ) {
      const peerDigest = Object.hasOwn(peerHistory, r.id)
        ? peerHistory[r.id]
        : undefined;
      return peerDigest !== computeHistoryDigest(r.history);
    }
    return false;
  });

  const deltaMeals = meals.filter((m) => {
    const at = peerMeals[m.id];
    return !(typeof at === 'number' && at >= m.updatedAt);
  });

  const localSet = new Set(localImageHashes);
  const referenced = new Set<string>();
  for (const r of recipes) {
    if (r.deletedAt) continue;
    if (r.imageHash && localSet.has(r.imageHash)) {
      referenced.add(r.imageHash);
    }
    for (const rev of r.history ?? []) {
      const h = rev.snapshot.imageHash;
      if (h && localSet.has(h)) {
        referenced.add(h);
      }
    }
  }
  const missingImageHashes = [...referenced].filter((h) => !peerImages.has(h));

  const peerGroceryAt =
    typeof peer.groceryUpdatedAt === 'number' ? peer.groceryUpdatedAt : -1;
  const deltaGrocery =
    grocery && grocery.updatedAt > 0 && !(peerGroceryAt >= grocery.updatedAt)
      ? grocery
      : undefined;

  const deltaSessions = sessions.filter((s) => {
    if (s.updatedAt <= 0) return false;
    const at = peerSessions[s.key];
    return !(typeof at === 'number' && at >= s.updatedAt);
  });

  return {
    recipes: deltaRecipes,
    meals: deltaMeals,
    missingImageHashes,
    grocery: deltaGrocery,
    sessions: deltaSessions,
  };
}

export async function packArchive(input: {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: ImageRecord[];
  grocery?: GroceryListRecord;
  sessions?: CookSessionRecord[];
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
  if (input.grocery && input.grocery.updatedAt > 0) {
    payload.grocery = input.grocery;
  }
  const validSessions = (input.sessions ?? []).filter((s) => s.updatedAt > 0);
  if (validSessions.length > 0) {
    payload.sessions = validSessions;
  }
  return JSON.stringify(payload);
}

export function readArchive(text: string): {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: ImageRecord[];
  grocery?: GroceryListRecord;
  sessions: CookSessionRecord[];
} {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || parsed.version !== VERSION) {
    throw new TypeError('Not a valid Mize recipebook archive');
  }

  const rawRecipes = Array.isArray(parsed.recipes) ? parsed.recipes : [];
  const rawMeals = Array.isArray(parsed.meals) ? parsed.meals : [];
  const rawImages = Array.isArray(parsed.images) ? parsed.images : [];

  const recipes = rawRecipes
    .map(sanitizeRecipe)
    .filter((r): r is RecipeRecord => r !== undefined);
  const meals = rawMeals
    .map(sanitizeMeal)
    .filter((m): m is MealRecord => m !== undefined);
  const grocery = sanitizeGroceryList(parsed.grocery);
  const sessions = sanitizeSessionList(parsed.sessions);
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

  return { recipes, meals, images, grocery, sessions };
}
