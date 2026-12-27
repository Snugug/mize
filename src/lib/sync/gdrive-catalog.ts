/**
 * Pure serialization (with tombstone compaction), validation, forward-compat guards,
 * multi-catalog LWW reconciliation, and change detection for Drive `cookbook.json`.
 */
import type {
  GroceryListRecord,
  MealRecord,
  RecipeRecord,
} from '$lib/types';
import {
  DRIVE_CATALOG_VERSION,
  type DriveCatalogPayload,
} from './gdrive-types';
import {
  isRecord,
  sanitizeGroceryList,
  sanitizeMeal,
  sanitizeRecipe,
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
}): string {
  const payload: DriveCatalogPayload = {
    version: DRIVE_CATALOG_VERSION,
    recipes: input.recipes.map(compactRecipe),
    meals: input.meals.map(compactMeal),
  };
  if (input.grocery && input.grocery.updatedAt > 0) {
    payload.grocery = input.grocery;
  }
  return JSON.stringify(payload);
}

export function parseDriveCatalog(text: string): DriveCatalogPayload {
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

  return {
    version: DRIVE_CATALOG_VERSION,
    recipes,
    meals,
    ...(grocery ? { grocery } : {}),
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
  let grocery: GroceryListRecord | undefined;

  for (const catalog of catalogs) {
    for (const r of catalog.recipes) {
      if (shouldReplace(recipeMap.get(r.id), r)) {
        recipeMap.set(r.id, r);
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
  }

  return {
    version: DRIVE_CATALOG_VERSION,
    recipes: [...recipeMap.values()],
    meals: [...mealMap.values()],
    ...(grocery ? { grocery } : {}),
  };
}

export function hasLocalChangesForRemote(
  local: {
    recipes: RecipeRecord[];
    meals: MealRecord[];
    grocery?: GroceryListRecord;
  },
  remote: DriveCatalogPayload,
): boolean {
  const remoteRecipes = new Map(remote.recipes.map((r) => [r.id, r]));
  for (const r of local.recipes) {
    const rem = remoteRecipes.get(r.id);
    if (!rem || r.updatedAt > rem.updatedAt) return true;
    if (r.updatedAt === rem.updatedAt && Boolean(r.deletedAt) !== Boolean(rem.deletedAt)) {
      return true;
    }
  }

  const remoteMeals = new Map(remote.meals.map((m) => [m.id, m]));
  for (const m of local.meals) {
    const rem = remoteMeals.get(m.id);
    if (!rem || m.updatedAt > rem.updatedAt) return true;
    if (m.updatedAt === rem.updatedAt && Boolean(m.deletedAt) !== Boolean(rem.deletedAt)) {
      return true;
    }
  }

  const localGroceryAt = local.grocery?.updatedAt ?? 0;
  const remoteGroceryAt = remote.grocery?.updatedAt ?? 0;
  if (localGroceryAt > 0 && localGroceryAt > remoteGroceryAt) {
    return true;
  }

  return false;
}
