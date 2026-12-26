/**
 * Standalone reusable recipes (All-Butter Pie Crust & Horseradish Cream Sauce)
 * seeded into the prototype cookbook so the user can test sub-recipes in real Mize views.
 */
import { parseIngredientBlock } from '$lib/nlp';
import type { RecipeRecord } from '$lib/types';

export const DEMO_IDS = {
  pieCrust: '11111111-1111-4111-8111-111111111101',
  horseradish: '11111111-1111-4111-8111-111111111102',
  applePie: '11111111-1111-4111-8111-111111111103',
  pumpkinPie: '11111111-1111-4111-8111-111111111104',
  primeRib: '11111111-1111-4111-8111-111111111105',
  holidayMeal: '22222222-2222-4222-8222-222222222201',
} as const;

export function demoIngs(
  prefix: string,
  lines: string,
): ReturnType<typeof parseIngredientBlock> {
  const rows = lines
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return parseIngredientBlock(
    rows.join('\n'),
    rows.map((_, i) => `${prefix}-i${i + 1}`),
  );
}

export function createPieCrust(now: number): RecipeRecord {
  return {
    id: DEMO_IDS.pieCrust,
    updatedAt: now - 4000,
    name: 'All-Butter Pie Crust',
    source: 'House Baking Notes',
    yield: { min: 2, unit: 'crusts' },
    difficulty: 'medium',
    equipment: ['Food processor', 'Rolling pin', '9-inch pie plate'],
    rating: 5,
    favorite: true,
    groups: [
      {
        id: 'pc-dough',
        title: 'Mix & chill dough',
        ingredients: demoIngs(
          'pc-dough',
          `2 1/2 cups all-purpose flour
1 tsp kosher salt
1 tbsp granulated sugar
1 cup unsalted butter, cold and cubed
6 tbsp ice water`,
        ),
        procedure:
          'Pulse flour, salt, and sugar in a food processor.\nCut in cold butter until pea-sized pebbles form.\nDrizzle in ice water 1 tbsp at a time until dough holds when pinched.\nDivide into 2 discs, wrap tightly, and chill at least 2 hours (make ahead up to 2 days).',
        times: { active: { minMinutes: 15 }, inactive: { minMinutes: 120 }, manual: true },
        makeAhead: { daysAhead: 2 },
      },
      {
        id: 'pc-roll',
        title: 'Roll & chill shell',
        ingredients: demoIngs('pc-roll', `2 tbsp all-purpose flour, for dusting`),
        procedure:
          'Roll chilled dough on a lightly floured counter to a 12-inch circle.\nEase into a 9-inch pie plate, crimp the rim, and freeze 15 minutes before filling.',
        times: { active: { minMinutes: 12 }, inactive: { minMinutes: 15 }, manual: true },
      },
    ],
    variants: [
      {
        id: 'pc-gf',
        name: 'Gluten-Free',
        equipment: ['Parchment paper'],
        overrides: {
          'pc-dough': {
            title: 'Mix & chill dough',
            ingredients: demoIngs(
              'pc-gf-dough',
              `2 1/2 cups 1:1 gluten-free baking flour
1/2 tsp xanthan gum
1 tsp kosher salt
1 tbsp granulated sugar
1 cup unsalted butter, cold and cubed
8 tbsp ice water`,
            ),
            procedure:
              'Pulse gluten-free flour, xanthan gum, salt, and sugar.\nCut in cold butter until coarse crumbs form.\nAdd ice water gradually until pliable, wrap into 2 discs, and chill 2 hours (make ahead up to 2 days).',
            times: { active: { minMinutes: 15 }, inactive: { minMinutes: 120 }, manual: true },
            makeAhead: { daysAhead: 2 },
          },
          'pc-roll': {
            title: 'Roll & chill shell',
            ingredients: demoIngs('pc-gf-roll', `2 tbsp rice flour, for dusting`),
            procedure:
              'Roll chilled gluten-free dough between two sheets of parchment to 12 inches.\nTransfer gently into pie plate, patch any cracks, crimp, and freeze 15 minutes.',
            times: { active: { minMinutes: 12 }, inactive: { minMinutes: 15 }, manual: true },
          },
        },
        skippedGroupIds: [],
        insertedGroups: [],
      },
      {
        id: 'pc-spelt',
        name: 'Whole-Grain Spelt',
        overrides: {
          'pc-dough': {
            title: 'Mix & chill dough',
            ingredients: demoIngs(
              'pc-spelt-dough',
              `1 1/2 cups all-purpose flour
1 cup whole-grain spelt flour
1 tsp kosher salt
1 tbsp brown sugar
1 cup unsalted butter, cold and cubed
7 tbsp ice water`,
            ),
            procedure:
              'Pulse flours, salt, and brown sugar in a food processor.\nCut in cold butter until pea-sized pebbles form.\nDrizzle in ice water until dough holds, divide into 2 discs, and chill 2 hours (make ahead up to 2 days).',
            times: { active: { minMinutes: 15 }, inactive: { minMinutes: 120 }, manual: true },
            makeAhead: { daysAhead: 2 },
          },
        },
        skippedGroupIds: [],
        insertedGroups: [],
      },
    ],
  };
}

export function createHorseradishSauce(now: number): RecipeRecord {
  return {
    id: DEMO_IDS.horseradish,
    updatedAt: now - 5000,
    name: 'Horseradish Cream Sauce',
    source: 'Family Holiday Notebook',
    yield: { min: 1, unit: 'cup' },
    difficulty: 'easy',
    equipment: ['Medium bowl', 'Whisk'],
    rating: 5,
    favorite: true,
    groups: [
      {
        id: 'hs-whisk',
        title: 'Whisk & chill',
        ingredients: demoIngs(
          'hs-whisk',
          `1/2 cup sour cream
1/2 cup heavy cream, softly whipped
3 tbsp prepared horseradish, drained
1 tbsp Dijon mustard
2 tbsp fresh chives, finely chopped
1 tbsp fresh lemon juice
1/2 tsp kosher salt`,
        ),
        procedure:
          'Whisk sour cream, horseradish, Dijon mustard, lemon juice, and salt in a bowl.\nFold in softly whipped heavy cream and chopped chives.\nCover and chill at least 1 hour so the heat rounds out (make ahead up to 2 days).',
        times: { active: { minMinutes: 8 }, inactive: { minMinutes: 60 }, manual: true },
        makeAhead: { daysAhead: 2 },
      },
    ],
    variants: [
      {
        id: 'hs-hot',
        name: 'Extra-Hot Fresh Root',
        overrides: {
          'hs-whisk': {
            title: 'Grate, whisk & chill',
            ingredients: demoIngs(
              'hs-hot-whisk',
              `1/2 cup creme fraiche
1/2 cup heavy cream, softly whipped
4 tbsp fresh horseradish root, finely grated
1 tbsp Dijon mustard
2 tbsp fresh chives, finely chopped
1 tbsp apple cider vinegar
1/2 tsp kosher salt`,
            ),
            procedure:
              'Grate fresh horseradish root and immediately toss with apple cider vinegar.\nWhisk into creme fraiche, Dijon, and salt; fold in whipped cream and chives.\nChill 1 hour (make ahead up to 1 day).',
            times: { active: { minMinutes: 10 }, inactive: { minMinutes: 60 }, manual: true },
            makeAhead: { daysAhead: 1 },
          },
        },
        skippedGroupIds: [],
        insertedGroups: [],
      },
    ],
  };
}
