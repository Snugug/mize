/**
 * Live-linked Global Grocery List checkmark operations across included Meals,
 * standalone recipes/variants, and extra ingredients.
 */
import {
  applyMealShopReset,
  applyMealShopToggle,
  buildGlobalContributions,
  filterContributions,
  getItemsCanonicalKeys,
  getMealEntryCheckedKeys,
  getRecipeCanonicalKeys,
  resolveEntryActiveRecipe,
  resolveExtraIngredients,
  type GroceryFilterCriteria,
  type LinkedShopItem,
} from '$lib/grocery';
import { recipeEntryKey } from '$lib/recipe/variants';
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
import type { RecipeRecord } from '$lib/types';

export { mirrorRecipeSession, readRecipeSession, writeRecipeSession };
export {
  getIncludedMealsForRecipe,
  getRecipeShopCheckedKeys,
  resetRecipeShopKeys,
  toggleRecipeShopKey,
} from './recipe-shop-links.svelte';

function getRecipeMap(): Map<string, RecipeRecord> {
  return new Map(cookbook.recipes.map((r) => [r.id, r]));
}

export async function toggleLinkedShopItem(item: LinkedShopItem): Promise<void> {
  if (!cookbook.ready) await ensureCookbookLoaded();

  const shouldCheck = !item.checked;
  const targets = shouldCheck ? item.uncheckedRefs : item.contributorRefs;
  if (targets.length === 0) return;

  const recipeMap = getRecipeMap();
  const mealTargets = new Map<string, Set<string>>();
  const standaloneKeys = new Set<string>();
  let touchesExtra = false;

  for (const ref of targets) {
    if (ref.kind === 'meal-recipe') {
      let set = mealTargets.get(ref.mealId);
      if (!set) {
        set = new Set();
        mealTargets.set(ref.mealId, set);
      }
      set.add(ref.entryKey);
    } else if (ref.kind === 'standalone-recipe') {
      standaloneKeys.add(ref.entryKey);
    } else {
      touchesExtra = true;
    }
  }

  const writes: Promise<unknown>[] = [];

  for (const [mealId, entryKeys] of mealTargets) {
    const meal = cookbook.meals.find((m) => m.id === mealId);
    if (!meal) continue;
    const updated = applyMealShopToggle(
      structuredClone($state.snapshot(meal)),
      item.canonicalKey,
      entryKeys,
      shouldCheck,
      recipeMap,
    );
    writes.push(saveMeal(updated));
  }

  if (standaloneKeys.size > 0 || touchesExtra) {
    const copy = structuredClone($state.snapshot(cookbook.grocery));
    let changed = false;
    const mirrored: Array<{ entryKey: string; keys: string[] }> = [];

    if (standaloneKeys.size > 0) {
      copy.recipes = copy.recipes.map((entry) => {
        const entryKey = recipeEntryKey(entry.recipeId, entry.variantId);
        if (!standaloneKeys.has(entryKey)) return entry;
        const current = entry.checkedShopKeys ?? [];
        if (shouldCheck) {
          const activeRecipe = resolveEntryActiveRecipe(entry, recipeMap);
          if (
            !activeRecipe ||
            !getRecipeCanonicalKeys(activeRecipe).has(item.canonicalKey)
          ) {
            return entry;
          }
          if (current.includes(item.canonicalKey)) return entry;
          const nextKeys = [...current, item.canonicalKey];
          changed = true;
          mirrored.push({ entryKey, keys: nextKeys });
          return { ...entry, checkedShopKeys: nextKeys };
        }
        if (!current.includes(item.canonicalKey)) return entry;
        const nextKeys = current.filter((k) => k !== item.canonicalKey);
        changed = true;
        mirrored.push({ entryKey, keys: nextKeys });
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
        copy.extraCheckedShopKeys = current.filter(
          (k) => k !== item.canonicalKey,
        );
        changed = true;
      }
    }

    if (changed) {
      writes.push(saveGrocery(copy));
      for (const m of mirrored) {
        writes.push(mirrorRecipeSession(m.entryKey, { checkedShopKeys: m.keys }));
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
  const standaloneKeys = new Set<string>();
  let resetExtra = false;

  for (const c of visible) {
    if (c.ref.kind === 'meal-recipe') {
      let set = mealTargets.get(c.ref.mealId);
      if (!set) {
        set = new Set();
        mealTargets.set(c.ref.mealId, set);
      }
      set.add(c.ref.entryKey);
    } else if (c.ref.kind === 'standalone-recipe') {
      standaloneKeys.add(c.ref.entryKey);
    } else {
      resetExtra = true;
    }
  }

  const writes: Promise<unknown>[] = [];

  for (const [mealId, entryKeys] of mealTargets) {
    const meal = cookbook.meals.find((m) => m.id === mealId);
    if (!meal) continue;
    const hasChecked = meal.items.some((entry) => {
      const entryKey = recipeEntryKey(entry.recipeId, entry.variantId);
      if (!entryKeys.has(entryKey)) return false;
      const activeRecipe = resolveEntryActiveRecipe(entry, recipeMap);
      return getMealEntryCheckedKeys(meal, entry, activeRecipe).length > 0;
    });
    if (!hasChecked) continue;
    const updated = applyMealShopReset(
      structuredClone($state.snapshot(meal)),
      entryKeys,
      recipeMap,
    );
    writes.push(saveMeal(updated));
  }

  const copy = structuredClone($state.snapshot(cookbook.grocery));
  let groceryChanged = false;
  const clearedStandalone: string[] = [];

  if (standaloneKeys.size > 0) {
    copy.recipes = copy.recipes.map((entry) => {
      const entryKey = recipeEntryKey(entry.recipeId, entry.variantId);
      if (!standaloneKeys.has(entryKey)) return entry;
      if ((entry.checkedShopKeys?.length ?? 0) === 0) return entry;
      groceryChanged = true;
      clearedStandalone.push(entryKey);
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
    for (const key of clearedStandalone) {
      writes.push(mirrorRecipeSession(key, { checkedShopKeys: [] }));
    }
  }

  await Promise.all(writes);
}
