/**
 * Live-linked checkmark operations across Global Grocery List, Meal Grocery List,
 * and Recipe Shop views.
 */
import {
  applyMealShopReset,
  applyMealShopToggle,
  buildGlobalContributions,
  filterContributions,
  getItemsCanonicalKeys,
  getMealEntryCheckedKeys,
  getRecipeCanonicalKeys,
  resolveExtraIngredients,
  type GroceryFilterCriteria,
  type LinkedShopItem,
} from '$lib/grocery';
import {
  cookbook,
  ensureCookbookLoaded,
  saveGrocery,
  saveMeal,
} from '$lib/state/cookbook.svelte';
import {
  mirrorRecipeSession,
  readRecipeSession,
  writeRecipeSession,
} from '$lib/state/recipe-session-queue';
import type { MealRecord, RecipeRecord } from '$lib/types';

export { mirrorRecipeSession, readRecipeSession, writeRecipeSession };

function getRecipeMap(): Map<string, RecipeRecord> {
  return new Map(cookbook.recipes.map((r) => [r.id, r]));
}

export function getIncludedMealsForRecipe(recipeId: string): MealRecord[] {
  return cookbook.meals.filter(
    (m) => m.includeInGroceryList && m.items.some((i) => i.recipeId === recipeId),
  );
}

export async function toggleLinkedShopItem(item: LinkedShopItem): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const shouldCheck = !item.checked;
  const targets = shouldCheck ? item.uncheckedRefs : item.contributorRefs;
  if (targets.length === 0) return;

  const recipeMap = getRecipeMap();
  const mealTargets = new Map<string, Set<string>>();
  const standaloneIds = new Set<string>();
  let touchesExtra = false;

  for (const ref of targets) {
    if (ref.kind === 'meal-recipe') {
      let set = mealTargets.get(ref.mealId);
      if (!set) {
        set = new Set();
        mealTargets.set(ref.mealId, set);
      }
      set.add(ref.recipeId);
    } else if (ref.kind === 'standalone-recipe') {
      standaloneIds.add(ref.recipeId);
    } else {
      touchesExtra = true;
    }
  }

  const writes: Promise<unknown>[] = [];

  for (const [mealId, recipeIds] of mealTargets) {
    const meal = cookbook.meals.find((m) => m.id === mealId);
    if (!meal) continue;
    const updated = applyMealShopToggle(
      structuredClone($state.snapshot(meal)),
      item.canonicalKey,
      recipeIds,
      shouldCheck,
      recipeMap,
    );
    writes.push(saveMeal(updated));
  }

  if (standaloneIds.size > 0 || touchesExtra) {
    const copy = structuredClone($state.snapshot(cookbook.grocery));
    let changed = false;
    const mirrored: Array<{ recipeId: string; keys: string[] }> = [];

    if (standaloneIds.size > 0) {
      copy.recipes = copy.recipes.map((entry) => {
        if (!standaloneIds.has(entry.recipeId)) return entry;
        const current = entry.checkedShopKeys ?? [];
        if (shouldCheck) {
          const recipe = recipeMap.get(entry.recipeId);
          if (!recipe || !getRecipeCanonicalKeys(recipe).has(item.canonicalKey)) {
            return entry;
          }
          if (current.includes(item.canonicalKey)) return entry;
          const nextKeys = [...current, item.canonicalKey];
          changed = true;
          mirrored.push({ recipeId: entry.recipeId, keys: nextKeys });
          return { ...entry, checkedShopKeys: nextKeys };
        }
        if (!current.includes(item.canonicalKey)) return entry;
        const nextKeys = current.filter((k) => k !== item.canonicalKey);
        changed = true;
        mirrored.push({ recipeId: entry.recipeId, keys: nextKeys });
        return { ...entry, checkedShopKeys: nextKeys };
      });
    }

    if (touchesExtra) {
      const resolved = resolveExtraIngredients(copy);
      copy.extraIngredients = resolved.ingredients;
      copy.manualItems = [];
      const current = resolved.checkedShopKeys;
      if (shouldCheck) {
        if (
          getItemsCanonicalKeys(resolved.ingredients).has(item.canonicalKey) &&
          !current.includes(item.canonicalKey)
        ) {
          copy.extraCheckedShopKeys = [...current, item.canonicalKey];
          changed = true;
        }
      } else if (current.includes(item.canonicalKey)) {
        copy.extraCheckedShopKeys = current.filter((k) => k !== item.canonicalKey);
        changed = true;
      }
    }

    if (changed) {
      writes.push(saveGrocery(copy));
      for (const m of mirrored) {
        writes.push(mirrorRecipeSession(m.recipeId, { checkedShopKeys: m.keys }));
      }
    }
  }

  await Promise.all(writes);
}

export async function resetGlobalGroceryChecks(
  criteria: GroceryFilterCriteria = {},
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const recipeMap = getRecipeMap();
  const visible = filterContributions(
    buildGlobalContributions(cookbook.meals, cookbook.grocery, recipeMap),
    criteria,
  );

  const mealTargets = new Map<string, Set<string>>();
  const standaloneIds = new Set<string>();
  let resetExtra = false;

  for (const c of visible) {
    if (c.ref.kind === 'meal-recipe') {
      let set = mealTargets.get(c.ref.mealId);
      if (!set) {
        set = new Set();
        mealTargets.set(c.ref.mealId, set);
      }
      set.add(c.ref.recipeId);
    } else if (c.ref.kind === 'standalone-recipe') {
      standaloneIds.add(c.ref.recipeId);
    } else {
      resetExtra = true;
    }
  }

  const writes: Promise<unknown>[] = [];

  for (const [mealId, recipeIds] of mealTargets) {
    const meal = cookbook.meals.find((m) => m.id === mealId);
    if (!meal) continue;
    const hasChecked = meal.items.some((entry) => {
      if (!recipeIds.has(entry.recipeId)) return false;
      const recipe = recipeMap.get(entry.recipeId);
      return getMealEntryCheckedKeys(meal, entry, recipe).length > 0;
    });
    if (!hasChecked) continue;
    const updated = applyMealShopReset(
      structuredClone($state.snapshot(meal)),
      recipeIds,
      recipeMap,
    );
    writes.push(saveMeal(updated));
  }

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  let groceryChanged = false;
  const clearedStandalone: string[] = [];

  if (standaloneIds.size > 0) {
    copy.recipes = copy.recipes.map((entry) => {
      if (!standaloneIds.has(entry.recipeId)) return entry;
      if ((entry.checkedShopKeys?.length ?? 0) === 0) return entry;
      groceryChanged = true;
      clearedStandalone.push(entry.recipeId);
      return { ...entry, checkedShopKeys: [] };
    });
  }

  if (resetExtra) {
    const resolved = resolveExtraIngredients(copy);
    if (resolved.checkedShopKeys.length > 0) {
      copy.extraIngredients = resolved.ingredients;
      copy.extraCheckedShopKeys = [];
      copy.manualItems = [];
      groceryChanged = true;
    }
  }

  if (groceryChanged) {
    writes.push(saveGrocery(copy));
    for (const rid of clearedStandalone) {
      writes.push(mirrorRecipeSession(rid, { checkedShopKeys: [] }));
    }
  }

  await Promise.all(writes);
}

export function getRecipeShopCheckedKeys(
  recipeId: string,
  localCheckedKeys: readonly string[],
): { linked: boolean; checkedKeys: string[] } {
  const standalone = cookbook.grocery.recipes.find((r) => r.recipeId === recipeId);
  if (standalone) {
    return { linked: true, checkedKeys: standalone.checkedShopKeys ?? [] };
  }

  const includedMeals = getIncludedMealsForRecipe(recipeId);
  if (includedMeals.length === 0) {
    return { linked: false, checkedKeys: [...localCheckedKeys] };
  }

  const recipe = cookbook.recipes.find((r) => r.id === recipeId);
  if (!recipe) return { linked: true, checkedKeys: [] };

  const recipeKeys = [...getRecipeCanonicalKeys(recipe)];
  const entrySets = includedMeals
    .map((m) => {
      const entry = m.items.find((i) => i.recipeId === recipeId);
      return entry ? new Set(getMealEntryCheckedKeys(m, entry, recipe)) : null;
    })
    .filter((s): s is Set<string> => s !== null);

  const checkedKeys = recipeKeys.filter((k) => entrySets.every((s) => s.has(k)));
  return { linked: true, checkedKeys };
}

export async function toggleRecipeShopKey(
  recipeId: string,
  key: string,
  scale: number,
): Promise<string[]> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const recipeMap = getRecipeMap();
  const recipe = recipeMap.get(recipeId);
  const standalone = cookbook.grocery.recipes.find((r) => r.recipeId === recipeId);

  if (standalone) {
    const copy = structuredClone($state.snapshot(cookbook.grocery));
    const entry = copy.recipes.find((r) => r.recipeId === recipeId);
    if (!entry) return [];
    const current = entry.checkedShopKeys ?? [];
    const nextKeys = current.includes(key)
      ? current.filter((k) => k !== key)
      : [...current, key];
    entry.checkedShopKeys = nextKeys;
    await Promise.all([
      saveGrocery(copy),
      mirrorRecipeSession(recipeId, { scale, checkedShopKeys: nextKeys }),
    ]);
    return nextKeys;
  }

  const includedMeals = getIncludedMealsForRecipe(recipeId);
  if (includedMeals.length === 0 || !recipe) return [];

  const allChecked = includedMeals.every((m) => {
    const entry = m.items.find((i) => i.recipeId === recipeId);
    return entry
      ? getMealEntryCheckedKeys(m, entry, recipe).includes(key)
      : false;
  });
  const targetSet = new Set([recipeId]);

  await Promise.all(
    includedMeals.map((meal) =>
      saveMeal(
        applyMealShopToggle(
          structuredClone($state.snapshot(meal)),
          key,
          targetSet,
          !allChecked,
          recipeMap,
        ),
      ),
    ),
  );

  return getRecipeShopCheckedKeys(recipeId, []).checkedKeys;
}

export async function resetRecipeShopKeys(
  recipeId: string,
  scale: number,
): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const standalone = cookbook.grocery.recipes.find((r) => r.recipeId === recipeId);
  if (standalone) {
    if ((standalone.checkedShopKeys?.length ?? 0) === 0) return;
    const copy = structuredClone($state.snapshot(cookbook.grocery));
    const entry = copy.recipes.find((r) => r.recipeId === recipeId);
    if (entry) entry.checkedShopKeys = [];
    await Promise.all([
      saveGrocery(copy),
      mirrorRecipeSession(recipeId, { scale, checkedShopKeys: [] }),
    ]);
    return;
  }

  const includedMeals = getIncludedMealsForRecipe(recipeId);
  if (includedMeals.length === 0) return;
  const recipeMap = getRecipeMap();
  const targetSet = new Set([recipeId]);

  await Promise.all(
    includedMeals.map((meal) =>
      saveMeal(
        applyMealShopReset(
          structuredClone($state.snapshot(meal)),
          targetSet,
          recipeMap,
        ),
      ),
    ),
  );
}
