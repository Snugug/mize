import { describe, expect, it } from 'vitest';
import {
  CorruptCatalogError,
  hasLocalChangesForRemote,
  mergeRemoteCatalogs,
  parseDriveCatalog,
  serializeDriveCatalog,
  UpdateRequiredError,
} from '$lib/sync/gdrive-catalog';
import type {
  CookSessionRecord,
  GroceryListRecord,
  MealRecord,
  RecipeRecord,
} from '$lib/types';

const RECIPE_ID_1 = '11111111-1111-4111-8111-111111111111';
const RECIPE_ID_2 = '22222222-2222-4222-8222-222222222222';
const MEAL_ID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeRecipe(overrides: Partial<RecipeRecord> = {}): RecipeRecord {
  return {
    id: RECIPE_ID_1,
    updatedAt: 5000,
    name: 'Roasted Carrots',
    source: 'https://example.com/carrots',
    yield: { min: 4, unit: 'servings' },
    difficulty: 'easy',
    equipment: ['Sheet pan'],
    imageHash: 'a1b2c3d4e5f60718',
    rating: 5,
    favorite: true,
    groups: [
      {
        id: 'g1',
        title: 'Roast',
        ingredients: [],
        procedure: 'Roast at 425F for 25 min.',
        times: {},
      },
    ],
    ...overrides,
  };
}

function makeMeal(overrides: Partial<MealRecord> = {}): MealRecord {
  return {
    id: MEAL_ID_1,
    updatedAt: 6000,
    name: 'Sunday Dinner',
    items: [{ recipeId: RECIPE_ID_1, scale: 1, addedAt: 5500 }],
    checkedShopKeys: ['carrots'],
    ...overrides,
  };
}

describe('gdrive-catalog', () => {
  it('round-trips live recipes, meals, and grocery list while compacting tombstones', () => {
    const deletedRecipe = makeRecipe({
      id: RECIPE_ID_2,
      updatedAt: 7000,
      deletedAt: 7000,
      name: 'Huge Deleted Recipe',
    });
    const deletedMeal = makeMeal({
      updatedAt: 7500,
      deletedAt: 7500,
      name: 'Deleted Meal',
    });
    const grocery: GroceryListRecord = {
      id: 'global',
      updatedAt: 8000,
      recipes: [],
      manualItems: [
        { id: 'm1', text: 'Olive oil', checked: false, addedAt: 7900 },
      ],
    };

    const json = serializeDriveCatalog({
      recipes: [makeRecipe(), deletedRecipe],
      meals: [deletedMeal],
      grocery,
    });
    const raw = JSON.parse(json) as { recipes: RecipeRecord[]; meals: MealRecord[] };
    const rawTombstone = raw.recipes.find((r) => r.id === RECIPE_ID_2)!;
    expect(rawTombstone.groups).toEqual([]);
    expect(rawTombstone.imageHash).toBeUndefined();
    expect(rawTombstone.name).toBe('');
    expect(raw.meals[0].items).toEqual([]);
    expect(raw.meals[0].name).toBe('');

    const parsed = parseDriveCatalog(json);
    expect(parsed.recipes).toHaveLength(2);
    expect(parsed.recipes.find((r) => r.id === RECIPE_ID_1)?.name).toBe(
      'Roasted Carrots',
    );
    expect(parsed.recipes.find((r) => r.id === RECIPE_ID_2)?.deletedAt).toBe(
      7000,
    );
    expect(parsed.meals[0].deletedAt).toBe(7500);
    expect(parsed.grocery).toEqual(grocery);
  });

  it('rejects future versions with UpdateRequiredError and invalid payloads with CorruptCatalogError', () => {
    expect(() =>
      parseDriveCatalog(JSON.stringify({ version: 2, recipes: [], meals: [] })),
    ).toThrow(UpdateRequiredError);

    expect(() => parseDriveCatalog('{not valid json')).toThrow(
      CorruptCatalogError,
    );
    expect(() =>
      parseDriveCatalog(JSON.stringify({ version: 1, recipes: 'nope', meals: [] })),
    ).toThrow(CorruptCatalogError);
  });

  it('reconciles duplicate remote catalogs via LWW with deterministic tie-breaking', () => {
    const canonical = parseDriveCatalog(
      serializeDriveCatalog({
        recipes: [
          makeRecipe({ id: RECIPE_ID_1, updatedAt: 5000, name: 'Canonical V1' }),
          makeRecipe({ id: RECIPE_ID_2, updatedAt: 6000, name: 'Live Tie' }),
        ],
        meals: [makeMeal({ updatedAt: 4000, name: 'Older Meal' })],
      }),
    );

    const duplicate = parseDriveCatalog(
      serializeDriveCatalog({
        recipes: [
          makeRecipe({ id: RECIPE_ID_1, updatedAt: 5000, name: 'Duplicate Tie' }),
          makeRecipe({
            id: RECIPE_ID_2,
            updatedAt: 6000,
            deletedAt: 6000,
            name: 'Deleted Tie',
          }),
        ],
        meals: [makeMeal({ updatedAt: 7000, name: 'Newer Meal' })],
      }),
    );

    const merged = mergeRemoteCatalogs([canonical, duplicate]);
    // Equal live updatedAt keeps canonical
    expect(merged.recipes.find((r) => r.id === RECIPE_ID_1)?.name).toBe(
      'Canonical V1',
    );
    // Equal updatedAt prefers tombstone over live
    expect(merged.recipes.find((r) => r.id === RECIPE_ID_2)?.deletedAt).toBe(
      6000,
    );
    // Higher updatedAt wins
    expect(merged.meals[0].name).toBe('Newer Meal');
  });

  it('detects when local cookbook has changes newer than or missing from remote', () => {
    const r1 = makeRecipe({ updatedAt: 5000 });
    const m1 = makeMeal({ updatedAt: 6000 });
    const remote = parseDriveCatalog(
      serializeDriveCatalog({ recipes: [r1], meals: [m1] }),
    );

    expect(hasLocalChangesForRemote({ recipes: [r1], meals: [m1] }, remote)).toBe(
      false,
    );
    expect(
      hasLocalChangesForRemote(
        { recipes: [{ ...r1, updatedAt: 5001 }], meals: [m1] },
        remote,
      ),
    ).toBe(true);
    expect(
      hasLocalChangesForRemote(
        {
          recipes: [r1, makeRecipe({ id: RECIPE_ID_2, updatedAt: 1000 })],
          meals: [m1],
        },
        remote,
      ),
    ).toBe(true);
    expect(
      hasLocalChangesForRemote(
        {
          recipes: [r1],
          meals: [m1],
          grocery: { id: 'global', updatedAt: 9000, recipes: [], manualItems: [] },
        },
        remote,
      ),
    ).toBe(true);
  });

  it('round-trips, LWW-reconciles, change-detects, and compacts tombstoned meal/recipe sessions', () => {
    const mealSession: CookSessionRecord = {
      key: `meal:${MEAL_ID_1}:${RECIPE_ID_1}`,
      scale: 1,
      checkedIngredientIds: ['ing-1'],
      checkedGroupIds: ['g1:0'],
      checkedShopKeys: [],
      updatedAt: 8500,
    };
    const deletedMealSession: CookSessionRecord = {
      key: 'meal:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:11111111-1111-4111-8111-111111111111',
      scale: 1,
      checkedIngredientIds: [],
      checkedGroupIds: ['g1:0'],
      checkedShopKeys: [],
      updatedAt: 8600,
    };
    const deletedMeal = makeMeal({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      updatedAt: 9000,
      deletedAt: 9000,
    });

    const json = serializeDriveCatalog({
      recipes: [makeRecipe()],
      meals: [makeMeal(), deletedMeal],
      sessions: [mealSession, deletedMealSession],
    });
    const parsed = parseDriveCatalog(json);
    expect(parsed.sessions).toEqual([mealSession]);

    // No local changes when remote already has equal timestamp (and tombstoned session excluded on both sides)
    expect(
      hasLocalChangesForRemote(
        {
          recipes: [makeRecipe()],
          meals: [makeMeal(), deletedMeal],
          sessions: [mealSession, deletedMealSession],
        },
        parsed,
      ),
    ).toBe(false);

    // Newer local session triggers push
    expect(
      hasLocalChangesForRemote(
        {
          recipes: [makeRecipe()],
          meals: [makeMeal(), deletedMeal],
          sessions: [{ ...mealSession, checkedGroupIds: [], updatedAt: 9500 }],
        },
        parsed,
      ),
    ).toBe(true);

    // Duplicate remote catalogs reconcile sessions via LWW
    const dup = parseDriveCatalog(
      serializeDriveCatalog({
        recipes: [makeRecipe()],
        meals: [makeMeal()],
        sessions: [{ ...mealSession, checkedGroupIds: ['g1:0', 'g1:1'], updatedAt: 9200 }],
      }),
    );
    const merged = mergeRemoteCatalogs([parsed, dup]);
    expect(merged.sessions).toEqual([
      { ...mealSession, checkedGroupIds: ['g1:0', 'g1:1'], updatedAt: 9200 },
    ]);
  });
});
