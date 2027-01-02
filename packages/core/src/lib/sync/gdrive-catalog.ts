/**
 * Pure serialization (with tombstone compaction), validation, forward-compat guards,
 * multi-catalog LWW reconciliation, and change detection for Drive `cookbook.json`.
 */
import {
  computeHistoryDigest,
  effectiveHistoryForMerge,
  mergeRecipeHistory,
} from '$lib/recipe/history';
import type {
  CookSessionRecord,
  GroceryListRecord,
  MealRecord,
  RecipeRecord,
} from '$lib/types';
import {
  DRIVE_CATALOG_VERSION,
  type DriveCatalogPayload,
} from './gdrive-types';
import {
  filterLiveSessions,
  isRecord,
  sanitizeGroceryList,
  sanitizeMeal,
  sanitizeRecipe,
  sanitizeSessionList,
} from './validate';

export class UpdateRequiredError extends Error {
  constructor(version: number) {
    super(`Unsupported Drive cookbook version ${version}`);
    this.name = 'UpdateRequiredError';
  }
}

export class CorruptCatalogError extends Error {
  constructor(message = 'Remote cookbook catalog could not be read') {
    super(message);
    this.name = 'CorruptCatalogError';
  }
}

function compactRecipe(recipe: RecipeRecord): RecipeRecord {
  if (!recipe.deletedAt) return recipe;
  return {
    id: recipe.id,
    updatedAt: recipe.updatedAt,
    deletedAt: recipe.deletedAt,
    name: '',
    source: '',
    yield: { min: 1, unit: 'servings' },
    difficulty: 'easy',
    equipment: [],
    rating: 0,
    favorite: false,
    groups: [],
  };
}

function compactMeal(meal: MealRecord): MealRecord {
  if (!meal.deletedAt) return meal;
  return {
    id: meal.id,
    updatedAt: meal.updatedAt,
    deletedAt: meal.deletedAt,
    name: '',
    items: [],
    checkedShopKeys: [],
  };
}

export function serializeDriveCatalog(input: {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  grocery?: GroceryListRecord;
  sessions?: CookSessionRecord[];
}): string {
  const payload: DriveCatalogPayload = {
    version: DRIVE_CATALOG_VERSION,
    recipes: input.recipes.map(compactRecipe),
    meals: input.meals.map(compactMeal),
  };
  if (input.grocery && input.grocery.updatedAt > 0) {
    payload.grocery = input.grocery;
  }
  const liveSessions = filterLiveSessions(
    input.sessions ?? [],
    input.recipes,
    input.meals,
  );
  if (liveSessions.length > 0) {
    payload.sessions = liveSessions;
  }
  return JSON.stringify(payload);
}

export const MAX_DRIVE_CATALOG_BYTES = 25 * 1024 * 1024;
const catalogEncoder = new TextEncoder();

export function parseDriveCatalog(text: string): DriveCatalogPayload {
  if (
    typeof text !== 'string' ||
    text.length > MAX_DRIVE_CATALOG_BYTES ||
    (text.length > MAX_DRIVE_CATALOG_BYTES / 3 &&
      catalogEncoder.encode(text).byteLength > MAX_DRIVE_CATALOG_BYTES)
  ) {
    throw new CorruptCatalogError(
      'Remote cookbook.json exceeds maximum allowed size',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CorruptCatalogError('Invalid JSON in remote cookbook.json');
  }

  if (!isRecord(parsed)) {
    throw new CorruptCatalogError('Remote cookbook.json must be an object');
  }

  if (
    typeof parsed.version === 'number' &&
    Number.isFinite(parsed.version) &&
    parsed.version > DRIVE_CATALOG_VERSION
  ) {
    throw new UpdateRequiredError(parsed.version);
  }

  if (
    parsed.version !== DRIVE_CATALOG_VERSION ||
    !Array.isArray(parsed.recipes) ||
    !Array.isArray(parsed.meals)
  ) {
    throw new CorruptCatalogError('Invalid remote cookbook.json schema');
  }

  const recipes = parsed.recipes
    .map(sanitizeRecipe)
    .filter((r): r is RecipeRecord => r !== undefined);
  const meals = parsed.meals
    .map(sanitizeMeal)
    .filter((m): m is MealRecord => m !== undefined);
  const grocery = sanitizeGroceryList(parsed.grocery);
  const sessions = sanitizeSessionList(parsed.sessions);

  return {
    version: DRIVE_CATALOG_VERSION,
    recipes,
    meals,
    ...(grocery ? { grocery } : {}),
    ...(sessions.length > 0 ? { sessions } : {}),
  };
}

function shouldReplace<T extends { updatedAt: number; deletedAt?: number }>(
  existing: T | undefined,
  candidate: T,
): boolean {
  if (!existing) return true;
  if (candidate.updatedAt !== existing.updatedAt) {
    return candidate.updatedAt > existing.updatedAt;
  }
  // Deterministic tie-breaker: tombstone wins over live; otherwise keep earlier canonical record
  return Boolean(candidate.deletedAt) && !existing.deletedAt;
}

export function mergeRemoteCatalogs(
  catalogs: DriveCatalogPayload[],
): DriveCatalogPayload {
  const recipeMap = new Map<string, RecipeRecord>();
  const mealMap = new Map<string, MealRecord>();
  const sessionMap = new Map<string, CookSessionRecord>();
  let grocery: GroceryListRecord | undefined;

  for (const catalog of catalogs) {
    for (const r of catalog.recipes) {
      const prev = recipeMap.get(r.id);
      if (!prev) {
        recipeMap.set(r.id, r);
      } else {
        const incomingWins = shouldReplace(prev, r);
        const winner = incomingWins ? r : prev;
        const loser = incomingWins ? prev : r;
        if (winner.deletedAt) {
          recipeMap.set(r.id, winner);
        } else if (prev.history?.length || r.history?.length) {
          const mergedHistory = mergeRecipeHistory(
            effectiveHistoryForMerge(winner),
            effectiveHistoryForMerge(loser),
          );
          const next: RecipeRecord = { ...winner };
          if (mergedHistory && mergedHistory.length > 0) {
            next.history = mergedHistory;
          } else {
            delete next.history;
          }
          recipeMap.set(r.id, next);
        } else if (incomingWins) {
          recipeMap.set(r.id, r);
        }
      }
    }
    for (const m of catalog.meals) {
      if (shouldReplace(mealMap.get(m.id), m)) {
        mealMap.set(m.id, m);
      }
    }
    if (catalog.grocery && catalog.grocery.updatedAt > 0) {
      if (!grocery || catalog.grocery.updatedAt > grocery.updatedAt) {
        grocery = catalog.grocery;
      }
    }
    for (const s of catalog.sessions ?? []) {
      const prev = sessionMap.get(s.key);
      if (!prev || s.updatedAt > prev.updatedAt) {
        sessionMap.set(s.key, s);
      }
    }
  }

  const mergedSessions = [...sessionMap.values()];
  return {
    version: DRIVE_CATALOG_VERSION,
    recipes: [...recipeMap.values()],
    meals: [...mealMap.values()],
    ...(grocery ? { grocery } : {}),
    ...(mergedSessions.length > 0 ? { sessions: mergedSessions } : {}),
  };
}

export function selectWinningRemoteRecipes(
  remoteRecipes: readonly RecipeRecord[],
  localRecipes: readonly RecipeRecord[],
): RecipeRecord[] {
  const localRecipeMap = new Map(localRecipes.map((r) => [r.id, r]));
  return remoteRecipes.filter((r) => {
    if (r.deletedAt) return false;
    const local = localRecipeMap.get(r.id);
    if (!local || r.updatedAt > local.updatedAt) return true;
    if (local.deletedAt) return false;
    if (
      r.history &&
      r.history.length > 0 &&
      computeHistoryDigest(r.history) !==
        (local.history?.length ? computeHistoryDigest(local.history) : '')
    ) {
      return true;
    }
    return (
      r.updatedAt === local.updatedAt &&
      Boolean(r.imageHash) &&
      local.imageHash === r.imageHash
    );
  });
}

export function hasLocalChangesForRemote(
  local: {
    recipes: RecipeRecord[];
    meals: MealRecord[];
    grocery?: GroceryListRecord;
    sessions?: CookSessionRecord[];
  },
  remote: DriveCatalogPayload,
): boolean {
  const remoteRecipes = new Map(remote.recipes.map((r) => [r.id, r]));
  for (const r of local.recipes) {
    const rem = remoteRecipes.get(r.id);
    if (!rem || r.updatedAt > rem.updatedAt) return true;
    if (r.updatedAt === rem.updatedAt && Boolean(r.deletedAt) && !rem.deletedAt) {
      return true;
    }
    if (
      !r.deletedAt &&
      !rem.deletedAt &&
      r.history &&
      r.history.length > 0 &&
      computeHistoryDigest(r.history) !==
        (rem.history?.length ? computeHistoryDigest(rem.history) : '')
    ) {
      return true;
    }
  }

  const remoteMeals = new Map(remote.meals.map((m) => [m.id, m]));
  for (const m of local.meals) {
    const rem = remoteMeals.get(m.id);
    if (!rem || m.updatedAt > rem.updatedAt) return true;
    if (m.updatedAt === rem.updatedAt && Boolean(m.deletedAt) && !rem.deletedAt) {
      return true;
    }
  }

  const localGroceryAt = local.grocery?.updatedAt ?? 0;
  const remoteGroceryAt = remote.grocery?.updatedAt ?? 0;
  if (localGroceryAt > 0 && localGroceryAt > remoteGroceryAt) {
    return true;
  }

  const liveLocalSessions = filterLiveSessions(
    local.sessions ?? [],
    local.recipes,
    local.meals,
  );
  const remoteSessions = new Map(
    (remote.sessions ?? []).map((s) => [s.key, s]),
  );
  for (const s of liveLocalSessions) {
    const rem = remoteSessions.get(s.key);
    if (!rem || s.updatedAt > rem.updatedAt) return true;
  }

  return false;
}
