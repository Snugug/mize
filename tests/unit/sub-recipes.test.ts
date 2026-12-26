import { describe, expect, it } from 'vitest';
import {
  buildLinkedShopItems,
  buildMealContributions,
} from '$lib/grocery';
import { buildMealPrepPlanWithSubRecipes } from '$lib/planner/sub-recipes';
import { DEMO_IDS } from '$lib/proto/demo-components';
import { createDemoMeal, createDemoRecipes } from '$lib/proto/demo-data';
import {
  detectCycle,
  resolveRecipeWithSubRecipes,
} from '$lib/recipe/sub-recipes';
import { isOverrideEquivalentToBase } from '$lib/state/recipe-editor-variants';
import { sanitizeRecipe } from '$lib/sync/validate-recipe';

describe('sub-recipes core integration', () => {
  const recipes = createDemoRecipes();
  const recipeMap = new Map(recipes.map((r) => [r.id, r]));
  const meal = createDemoMeal();

  it('resolves parent recipe variants that override a sub-recipe to a sub-recipe variant', () => {
    const applePie = recipeMap.get(DEMO_IDS.applePie)!;
    const baseView = resolveRecipeWithSubRecipes(applePie, recipeMap);
    expect(baseView.allBlocks[0].targetDisplayName).toBe('All-Butter Pie Crust');
    expect(baseView.activeRecipe.equipment).toContain('Food processor');

    const gfView = resolveRecipeWithSubRecipes(applePie, recipeMap, {
      variantId: 'ap-gf',
    });
    expect(gfView.allBlocks[0].targetDisplayName).toBe(
      'All-Butter Pie Crust · Gluten-Free',
    );
    expect(gfView.activeRecipe.equipment).toContain('Parchment paper');
  });

  it('detects direct and transitive cycles without looping', () => {
    expect(detectCycle(DEMO_IDS.pieCrust, DEMO_IDS.applePie, recipeMap)).toEqual([
      DEMO_IDS.pieCrust,
      DEMO_IDS.applePie,
      DEMO_IDS.pieCrust,
    ]);
    expect(detectCycle(DEMO_IDS.applePie, DEMO_IDS.horseradish, recipeMap)).toBeNull();
  });

  it('rolls up scaled sub-recipe groceries across a meal and respects optional step exclusion', () => {
    const mealWithAll = meal;
    const allContribs = buildMealContributions(mealWithAll, recipeMap);
    const allItems = buildLinkedShopItems(allContribs);
    expect(allItems.some((i) => i.canonicalKey.includes('horseradish'))).toBe(true);

    // Exclude optional horseradish cream sauce step on Prime Rib
    const mealNoSauce = {
      ...meal,
      items: meal.items.map((item) =>
        item.recipeId === DEMO_IDS.primeRib
          ? { ...item, excludedOptionalGroupIds: ['pr-sauce'] }
          : item,
      ),
    };
    const noSauceItems = buildLinkedShopItems(
      buildMealContributions(mealNoSauce, recipeMap),
    );
    expect(noSauceItems.some((i) => i.canonicalKey.includes('horseradish'))).toBe(
      false,
    );

    // Butter across Apple Pie (1x crust = 1 cup + 2 tbsp filling) + Pumpkin Pie (0.5x crust = 0.5 cup) + Prime Rib (2 tbsp)
    const butter = allItems.find((i) => i.canonicalKey.includes('butter'));
    expect(butter).toBeDefined();
    expect(butter?.amountSummary).toBe('1¾ cups');
  });

  it('combines shared sub-recipes into a single scaled batch in meal prep plan', () => {
    const batched = buildMealPrepPlanWithSubRecipes(meal, recipeMap, {
      batchShared: true,
    });
    expect(batched.sharedBatches).toHaveLength(1);
    expect(batched.sharedBatches[0].totalScale).toBe(1.5);
    const allTasks = batched.plan.days.flatMap((d) =>
      d.windows.flatMap((w) => w.tasks),
    );
    expect(
      allTasks.some(
        (t) =>
          t.recipeName.includes('All-Butter Pie Crust') && t.scale === 1.5,
      ),
    ).toBe(true);
  });

  it('preserves subRecipe through sanitizeRecipe and detects subRecipe variant override diffs', () => {
    const applePie = recipeMap.get(DEMO_IDS.applePie)!;
    const sanitized = sanitizeRecipe(applePie);
    expect(sanitized?.groups[0].subRecipe).toEqual({
      recipeId: DEMO_IDS.pieCrust,
      scale: 1,
    });
    expect(
      sanitized?.variants?.[0].overrides['ap-crust']?.subRecipe,
    ).toEqual({
      recipeId: DEMO_IDS.pieCrust,
      variantId: 'pc-gf',
      scale: 1,
    });

    const baseStep = applePie.groups[0];
    const gfOverride = applePie.variants![0].overrides['ap-crust'];
    expect(isOverrideEquivalentToBase(gfOverride, baseStep)).toBe(false);
  });
});
