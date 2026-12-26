/**
 * Prototype demo recipes and Holiday Dinner meal seeded when the prototype IndexedDB is empty.
 */
import type { MealRecord, RecipeRecord } from '$lib/types';
import {
  createHorseradishSauce,
  createPieCrust,
  DEMO_IDS,
  demoIngs,
} from './demo-components';

export function createDemoRecipes(): RecipeRecord[] {
  const now = Date.now();
  const pieCrust = createPieCrust(now);
  const horseradishSauce = createHorseradishSauce(now);

  const applePie: RecipeRecord = {
    id: DEMO_IDS.applePie,
    updatedAt: now,
    name: 'Spiced Apple Pie',
    source: 'Autumn Bakebook',
    yield: { min: 8, unit: 'slices' },
    difficulty: 'medium',
    equipment: ['9-inch pie plate', 'Rimmed baking sheet', 'Large skillet'],
    rating: 5,
    favorite: true,
    groups: [
      {
        id: 'ap-crust',
        title: 'Make double pie crust',
        ingredients: [],
        procedure: '',
        times: {},
        subRecipe: { recipeId: DEMO_IDS.pieCrust, scale: 1 },
      },
      {
        id: 'ap-filling',
        title: 'Macerate & par-cook apples',
        ingredients: demoIngs(
          'ap-filling',
          `3 lb Honeycrisp apples, peeled and sliced
3/4 cup granulated sugar
2 tbsp unsalted butter
3 tbsp all-purpose flour
1 1/2 tsp ground cinnamon
1/4 tsp freshly grated nutmeg
1 tbsp fresh lemon juice
1/4 tsp kosher salt`,
        ),
        procedure:
          'Toss sliced apples with sugar, lemon juice, cinnamon, nutmeg, and salt.\nSaute apples in butter over medium heat for 8 minutes until just tender; stir in flour.\nCool filling to room temperature so it does not melt the crust.',
        times: { active: { minMinutes: 20 }, inactive: { minMinutes: 25 }, manual: true },
      },
      {
        id: 'ap-bake',
        title: 'Fill, lattice & bake',
        ingredients: demoIngs(
          'ap-bake',
          `1 large egg, beaten for wash
1 tbsp coarse sanding sugar`,
        ),
        procedure:
          'Preheat oven to 375°F with a rimmed baking sheet on the lower rack.\nMound cooled apple filling into the chilled bottom shell and weave top crust into a lattice.\nBrush with egg wash, sprinkle sanding sugar, and bake 55 minutes until deep golden and bubbling.\nCool completely at room temperature for at least 2 hours before slicing.',
        times: {
          active: { minMinutes: 15 },
          inactive: { minMinutes: 55 },
          rest: { minMinutes: 120 },
          manual: true,
        },
      },
    ],
    variants: [
      {
        id: 'ap-gf',
        name: 'Gluten-Free',
        overrides: {
          'ap-crust': {
            title: 'Make gluten-free double pie crust',
            ingredients: [],
            procedure: '',
            times: {},
            subRecipe: {
              recipeId: DEMO_IDS.pieCrust,
              variantId: 'pc-gf',
              scale: 1,
            },
          },
          'ap-filling': {
            title: 'Macerate & par-cook apples',
            ingredients: demoIngs(
              'ap-gf-filling',
              `3 lb Honeycrisp apples, peeled and sliced
3/4 cup granulated sugar
2 tbsp unsalted butter
2 tbsp cornstarch
1 1/2 tsp ground cinnamon
1/4 tsp freshly grated nutmeg
1 tbsp fresh lemon juice
1/4 tsp kosher salt`,
            ),
            procedure:
              'Toss sliced apples with sugar, lemon juice, cinnamon, nutmeg, and salt.\nSaute apples in butter over medium heat for 8 minutes until just tender; stir in cornstarch.\nCool filling to room temperature so it does not melt the crust.',
            times: { active: { minMinutes: 20 }, inactive: { minMinutes: 25 }, manual: true },
          },
        },
        skippedGroupIds: [],
        insertedGroups: [],
      },
    ],
  };

  const pumpkinPie: RecipeRecord = {
    id: DEMO_IDS.pumpkinPie,
    updatedAt: now - 1000,
    name: 'Maple Bourbon Pumpkin Pie',
    source: 'November Table',
    yield: { min: 8, unit: 'slices' },
    difficulty: 'easy',
    equipment: ['9-inch pie plate', 'Whisk', 'Fine-mesh sieve'],
    rating: 4,
    favorite: false,
    groups: [
      {
        id: 'pp-crust',
        title: 'Single bottom crust',
        ingredients: [],
        procedure: '',
        times: {},
        subRecipe: { recipeId: DEMO_IDS.pieCrust, scale: 0.5 },
      },
      {
        id: 'pp-custard',
        title: 'Whisk custard & bake',
        ingredients: demoIngs(
          'pp-custard',
          `15 oz pumpkin puree
1 cup heavy cream
1/2 cup pure maple syrup
1/3 cup dark brown sugar
3 large eggs
2 tbsp bourbon
1 1/2 tsp ground cinnamon
1 tsp ground ginger
1/2 tsp kosher salt`,
        ),
        procedure:
          'Preheat oven to 350°F.\nWhisk pumpkin puree, brown sugar, maple syrup, spices, and salt until smooth; whisk in eggs, cream, and bourbon.\nPour into chilled crust and bake 50 minutes until edges are set and center jiggles slightly.\nCool completely at room temperature for 2 hours before slicing.',
        times: {
          active: { minMinutes: 15 },
          inactive: { minMinutes: 50 },
          rest: { minMinutes: 120 },
          manual: true,
        },
      },
    ],
  };

  const primeRib: RecipeRecord = {
    id: DEMO_IDS.primeRib,
    updatedAt: now - 2000,
    name: 'Standing Prime Rib Roast',
    source: 'Holiday Mains',
    yield: { min: 8, unit: 'servings' },
    difficulty: 'hard',
    equipment: ['Roasting pan with rack', 'Probe thermometer'],
    rating: 5,
    favorite: true,
    groups: [
      {
        id: 'pr-brine',
        title: 'Dry brine roast',
        ingredients: demoIngs(
          'pr-brine',
          `7 lb bone-in ribeye roast, tied
2 tbsp kosher salt
1 tbsp cracked black pepper
4 cloves garlic, minced
2 tbsp fresh rosemary, chopped`,
        ),
        procedure:
          'Pat roast dry and coat evenly with kosher salt, pepper, garlic, and rosemary.\nSet uncovered on a wire rack over a sheet pan in the refrigerator overnight (24 hours).',
        times: { active: { minMinutes: 10 }, inactive: { minMinutes: 1440 }, manual: true },
        makeAhead: { daysAhead: 1 },
      },
      {
        id: 'pr-roast',
        title: 'Slow reverse-sear roast',
        ingredients: demoIngs('pr-roast', `2 tbsp unsalted butter, softened`),
        procedure:
          'Preheat oven to 250°F and rub roast lightly with softened butter.\nRoast until an instant-read thermometer in the center reads 122°F, about 3 hours.',
        times: { active: { minMinutes: 10 }, inactive: { minMinutes: 180 }, manual: true },
      },
      {
        id: 'pr-sauce',
        title: 'Make horseradish cream sauce',
        ingredients: [],
        procedure: '',
        times: {},
        optional: true,
        subRecipe: {
          recipeId: DEMO_IDS.horseradish,
          scale: 1,
        },
      },
      {
        id: 'pr-sear',
        title: 'Rest & high-heat crust',
        ingredients: [],
        procedure:
          'Tent roast loosely with foil and rest 45 minutes while oven heats to 500°F.\nReturn roast to the 500°F oven for 10 minutes until deeply browned and crisp.\nCarve into thick ribs and serve immediately with horseradish cream sauce.',
        times: {
          active: { minMinutes: 10 },
          inactive: { minMinutes: 10 },
          rest: { minMinutes: 45 },
          manual: true,
        },
      },
    ],
  };

  return [applePie, pumpkinPie, primeRib, pieCrust, horseradishSauce];
}

export function createDemoMeal(): MealRecord {
  const now = Date.now();
  return {
    id: DEMO_IDS.holidayMeal,
    updatedAt: now,
    name: 'Holiday Dinner',
    serveDate: '2026-12-25',
    serveTime: '18:00',
    includeInGroceryList: true,
    checkedShopKeys: [],
    items: [
      { recipeId: DEMO_IDS.primeRib, scale: 1, addedAt: now, checkedShopKeys: [] },
      { recipeId: DEMO_IDS.applePie, scale: 1, addedAt: now + 1, checkedShopKeys: [] },
      { recipeId: DEMO_IDS.pumpkinPie, scale: 1, addedAt: now + 2, checkedShopKeys: [] },
    ],
  };
}
