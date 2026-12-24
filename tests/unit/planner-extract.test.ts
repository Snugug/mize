import { describe, expect, it } from 'vitest';
import { parseIngredientBlock, parseProcedureTimes } from '$lib/nlp';
import { pickRangeMinutes } from '$lib/planner/estimate';
import { analyzeRecipeSteps } from '$lib/planner/extract';
import type { RecipeGroup, RecipeRecord } from '$lib/types';

function makeGroup(
  id: string,
  opts: {
    title?: string;
    ingredients?: string;
    procedure?: string;
    times?: RecipeGroup['times'];
    makeAhead?: RecipeGroup['makeAhead'];
  },
): RecipeGroup {
  const procedure = opts.procedure ?? '';
  return {
    id,
    title: opts.title,
    ingredients: parseIngredientBlock(opts.ingredients ?? ''),
    procedure,
    times: opts.times ?? parseProcedureTimes(procedure),
    makeAhead: opts.makeAhead,
  };
}

function makeRecipe(
  id: string,
  name: string,
  groups: RecipeGroup[],
  equipment: string[] = [],
): RecipeRecord {
  return {
    id,
    updatedAt: 1,
    name,
    source: '',
    yield: { min: 4, unit: 'servings' },
    difficulty: 'medium',
    equipment,
    rating: 0,
    favorite: false,
    groups,
  };
}

describe('planner culinary signal extraction & estimation', () => {
  it('marks multi-day inactive waits as required and widens maxMakeAheadDays from range max', () => {
    const recipe = makeRecipe('r-turkey', 'Dry-Brined Turkey', [
      makeGroup('g1', {
        title: 'Dry Brine',
        ingredients: '12 lb turkey\n3 tbsp kosher salt',
        procedure:
          'Pat dry, rub with salt, and refrigerate uncovered for 24 hours to 3 days.',
      }),
      makeGroup('g2', {
        title: 'Roast',
        procedure: 'Roast at 325°F for 2 hours 30 minutes. Rest 30 minutes before carving.',
      }),
    ]);

    const steps = analyzeRecipeSteps(recipe, 1);
    // 24 hr to 3 days -> p80 = 2.6 days -> rounds to 3 days before
    expect(steps[0].requiredDaysBefore).toBe(3);
    expect(steps[0].makeAheadSource).toBe('required');
    expect(steps[0].maxMakeAheadDays).toBeGreaterThanOrEqual(3);
    expect(steps[0].inactiveSpan).toEqual({ minMinutes: 1440, maxMinutes: 4320 });
    expect(steps[1].ovenTempF).toBe(325);
    expect(steps[1].resources).toContain('oven');
    expect(steps[1].holdMinutes).toBeGreaterThanOrEqual(30);
  });

  it('uses 80th percentile of time ranges for scheduling across same-day and multi-day spans', () => {
    expect(pickRangeMinutes({ minMinutes: 45, maxMinutes: 60 })).toBe(57);
    expect(pickRangeMinutes({ minMinutes: 120, maxMinutes: 180 })).toBe(168);
    expect(pickRangeMinutes({ minMinutes: 1440, maxMinutes: 2880 })).toBe(2592);
    expect(pickRangeMinutes({ minMinutes: 1440, maxMinutes: 5760 })).toBe(4896);
  });

  it('distinguishes mandatory overnight waits from optional "can be made the night before"', () => {
    const mandatory = makeRecipe('r-oats', 'Overnight Oats', [
      makeGroup('g1', {
        ingredients: '1 cup oats\n1 cup milk',
        procedure: 'Stir together and refrigerate overnight.',
      }),
    ]);
    const optional = makeRecipe('r-sauce', 'Cranberry Sauce', [
      makeGroup('g1', {
        ingredients: '12 oz cranberries\n1 cup sugar',
        procedure:
          'Simmer 15 minutes until burst. Can be made the night before and chilled.',
      }),
    ]);

    const mandatoryStep = analyzeRecipeSteps(mandatory, 1)[0];
    expect(mandatoryStep.implicitOvernight).toBe(true);
    expect(mandatoryStep.requiredDaysBefore).toBe(1);

    const optionalStep = analyzeRecipeSteps(optional, 1)[0];
    expect(optionalStep.implicitOvernight).toBe(false);
    expect(optionalStep.requiredDaysBefore).toBe(0);
    expect(optionalStep.makeAheadSource).toBe('explicit');
    expect(optionalStep.maxMakeAheadDays).toBeGreaterThanOrEqual(1);
  });

  it('extracts explicit make-ahead days from prose and schema hook', () => {
    const recipe = makeRecipe('r-pie', 'Apple Pie', [
      makeGroup('g1', {
        title: 'Pie Dough',
        procedure: 'Pulse butter and flour. Can be made up to 3 days ahead.',
      }),
      makeGroup('g2', {
        title: 'Filling',
        procedure: 'Toss apples with spices.',
        makeAhead: { daysAhead: 2 },
      }),
    ]);

    const steps = analyzeRecipeSteps(recipe, 1);
    expect(steps[0].makeAheadSource).toBe('explicit');
    expect(steps[0].maxMakeAheadDays).toBe(3);
    expect(steps[1].makeAheadSource).toBe('explicit');
    expect(steps[1].maxMakeAheadDays).toBe(2);
  });

  it('infers make-ahead for doughs/sauces/stocks in auto mode but respects serve-immediately guards', () => {
    const pie = makeRecipe('r-pie', 'Pumpkin Pie', [
      makeGroup('g1', {
        title: 'Crust',
        ingredients: '2 cups flour\n1 cup butter, cubed',
        procedure: 'Cut butter into flour, form disk, and wrap.',
      }),
      makeGroup('g2', {
        title: 'Bake',
        procedure: 'Bake at 350° for 50 minutes. Let cool completely.',
      }),
    ]);
    const salad = makeRecipe('r-salad', 'Green Salad', [
      makeGroup('g1', {
        title: 'Toss Salad',
        ingredients: '6 cups greens\n2 tbsp vinaigrette',
        procedure: 'Toss greens with vinaigrette and serve immediately.',
      }),
    ]);

    const pieSteps = analyzeRecipeSteps(pie, 1);
    expect(pieSteps[0].makeAheadSource).toBe('inferred');
    expect(pieSteps[0].maxMakeAheadDays).toBe(2);
    // Final baked step is NOT inferred make-ahead without explicit store/ahead wording
    expect(pieSteps[1].makeAheadSource).toBe('none');
    expect(pieSteps[1].ovenTempF).toBe(350);
    expect(pieSteps[1].holdMinutes).toBe(240);

    const saladSteps = analyzeRecipeSteps(salad, 1);
    expect(saladSteps[0].makeAheadSource).toBe('none');
    expect(saladSteps[0].holdMinutes).toBe(0);
    expect(saladSteps[0].serveImmediately).toBe(true);
  });

  it('never infers make-ahead for a Prime Rib roast or leftover storage notes, but honors explicit store-and-reheat', () => {
    const primeRib = makeRecipe('r-rib', 'Herb-Crusted Prime Rib', [
      makeGroup('g1', {
        title: 'Herb Butter & Roast',
        ingredients: '6 lb prime rib\n4 tbsp butter\n2 tbsp rosemary',
        procedure:
          'Rub prime rib with herb butter to form a crust. Roast at 250°F for 3 hours. Rest 30 minutes. Leftovers keep in the refrigerator for up to 4 days.',
      }),
    ]);
    const ribSteps = analyzeRecipeSteps(primeRib, 1);
    expect(ribSteps[0].makeAheadSource).toBe('none');
    expect(ribSteps[0].requiredDaysBefore).toBe(0);
    expect(ribSteps[0].holdMinutes).toBe(30);

    const braiseAhead = makeRecipe('r-braise', 'Braised Short Ribs', [
      makeGroup('g1', {
        title: 'Braise',
        procedure:
          'Braise at 325°F for 2 hours 30 minutes. Can be stored in the refrigerator for up to 3 days and reheated before serving.',
      }),
    ]);
    const braiseSteps = analyzeRecipeSteps(braiseAhead, 1);
    expect(braiseSteps[0].makeAheadSource).toBe('explicit');
    expect(braiseSteps[0].maxMakeAheadDays).toBe(3);
  });

  it('estimates untimed prep steps cleanly and skips empty groups', () => {
    const recipe = makeRecipe('r-prep', 'Mirepoix', [
      makeGroup('g1', {
        title: 'Prep aromatics',
        ingredients:
          '2 onions, finely diced\n3 carrots, peeled and chopped\n3 stalks celery, sliced\n4 cloves garlic, minced',
        procedure: 'Dice onions, chop carrots, slice celery, and mince garlic.',
      }),
      makeGroup('g2', {
        title: 'Empty',
        ingredients: '',
        procedure: '',
      }),
    ]);

    const est1x = analyzeRecipeSteps(recipe, 1);
    expect(est1x[0].estimated).toBe(true);
    expect(est1x[0].activeMinutes).toBeGreaterThanOrEqual(5);
    expect(est1x[0].activeMinutes).toBeLessThanOrEqual(25);
    expect(est1x[1].estimated).toBe(false);
    expect(est1x[1].activeMinutes).toBe(0);

    const est3x = analyzeRecipeSteps(recipe, 3);
    expect(est3x[0].activeMinutes).toBeGreaterThanOrEqual(est1x[0].activeMinutes);
  });

  it('extracts oven temperatures (°F, °C, bare °) while ignoring oil/internal meat temps and detecting broil', () => {
    const recipe = makeRecipe(
      'r-roast',
      'Roast Pork',
      [
        makeGroup('g1', {
          procedure:
            'Heat oil to 375°F to sear pork, then roast in a 180°C oven until internal temperature reaches 205°F.',
        }),
        makeGroup('g2', {
          procedure: 'Broil for 3 minutes until crisp.',
        }),
      ],
      ['oven'],
    );

    const steps = analyzeRecipeSteps(recipe, 1);
    expect(steps[0].ovenTempF).toBe(356);
    expect(steps[0].resources).toContain('oven');
    expect(steps[0].inactiveKind).toBe('oven');
    expect(steps[1].resources).toContain('broiler');

    const soup = makeRecipe('r-soup', 'Simmered Soup', [
      makeGroup('g1', { procedure: 'Simmer gently on the stovetop for 45 minutes.' }),
    ]);
    expect(analyzeRecipeSteps(soup, 1)[0].inactiveKind).toBe('stovetop');

    const chill = makeRecipe('r-chill', 'Cold Brine', [
      makeGroup('g1', { procedure: 'Refrigerate and brine for 24 hours.' }),
    ]);
    expect(analyzeRecipeSteps(chill, 1)[0].inactiveKind).toBe('chill');
  });
});
