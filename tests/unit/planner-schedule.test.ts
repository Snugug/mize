import { describe, expect, it } from 'vitest';
import { parseIngredientBlock, parseProcedureTimes } from '$lib/nlp';
import { buildPrepPlan, normalizeMealPlan, pruneMealPlan } from '$lib/planner';
import {
  canSwapWindowTasks,
  reorderMealWindowTasks,
  setMealDateTime,
  setMealOverride,
} from '$lib/planner/mutations';
import { WINDOW_PIN_MINUTES } from '$lib/planner/windows';
import type { MealRecord, RecipeGroup, RecipeRecord } from '$lib/types';

function makeGroup(
  id: string,
  title: string,
  procedure: string,
  ingredients = '',
): RecipeGroup {
  return {
    id,
    title,
    ingredients: parseIngredientBlock(ingredients),
    procedure,
    times: parseProcedureTimes(procedure),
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

describe('meal prep planner schedule & mutations', () => {
  const turkey = makeRecipe(
    'r-turkey',
    'Roast Turkey',
    [
      makeGroup(
        'g-brine',
        'Dry Brine',
        'Rub with salt and refrigerate uncovered for 24 hours to 3 days.',
        '12 lb turkey\n3 tbsp kosher salt',
      ),
      makeGroup(
        'g-roast',
        'Roast & Rest',
        'Roast at 325°F for 2 hours 30 minutes. Rest 30 minutes before carving.',
      ),
    ],
    ['oven'],
  );

  const gratin = makeRecipe(
    'r-gratin',
    'Potato Gratin',
    [
      makeGroup(
        'g-slice',
        'Slice & Layer',
        'Peel and thinly slice potatoes, layer with cream for 20 minutes.',
        '3 lb potatoes, peeled and sliced\n2 cups cream',
      ),
      makeGroup(
        'g-bake',
        'Bake Gratin',
        'Bake at 350°F for 60 minutes until bubbling and golden.',
      ),
    ],
    ['oven'],
  );

  const sprouts = makeRecipe(
    'r-sprouts',
    'Roasted Brussels Sprouts',
    [
      makeGroup(
        'g-roast',
        'High-Heat Roast',
        'Toss halved sprouts with oil for 10 minutes. Roast at 425°F for 25 minutes and serve immediately.',
        '2 lb brussels sprouts, halved',
      ),
    ],
    ['oven'],
  );

  const pie = makeRecipe(
    'r-pie',
    'Apple Pie',
    [
      makeGroup(
        'g-dough',
        'Pie Dough',
        'Mix flour and butter for 15 minutes. Can be made up to 3 days ahead.',
        '2 cups flour\n1 cup butter',
      ),
      makeGroup(
        'g-bake',
        'Bake Pie',
        'Bake at 375°F for 50 minutes. Let cool completely.',
      ),
    ],
    ['oven'],
  );

  it('schedules multi-day waits, explicit make-ahead, and safe oven shifts without inventing fake reheat steps', () => {
    const plan = buildPrepPlan({
      items: [
        { recipe: turkey, scale: 1 },
        { recipe: gratin, scale: 1 },
        { recipe: sprouts, scale: 1 },
        { recipe: pie, scale: 1 },
      ],
      serveDate: '2026-11-26',
      serveTime: '18:00',
    });

    const allTasks = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    const brineTask = allTasks.find((t) => t.id === 'r-turkey:g-brine');
    const pieDough = allTasks.find((t) => t.id === 'r-pie:g-dough');
    const pieBake = allTasks.find((t) => t.id === 'r-pie:g-bake');
    const gratinSlice = allTasks.find((t) => t.id === 'r-gratin:g-slice');
    const gratinBake = allTasks.find((t) => t.id === 'r-gratin:g-bake');
    const roastTask = allTasks.find((t) => t.id === 'r-turkey:g-roast');
    const sproutsTask = allTasks.find((t) => t.id === 'r-sprouts:g-roast');

    // 24 hr to 3 days dry-brine schedules at p80 -> Day -3
    expect(brineTask?.dayOffset).toBe(-3);
    expect(pieDough?.dayOffset).toBeLessThanOrEqual(-1);
    // Final cooked dishes and raw sliced potatoes stay on Day of
    expect(pieBake?.dayOffset).toBe(0);
    expect(gratinSlice?.dayOffset).toBe(0);
    expect(gratinBake?.dayOffset).toBe(0);
    expect(roastTask?.dayOffset).toBe(0);
    expect(sproutsTask?.dayOffset).toBe(0);

    // No fabricated synthetic reheat tasks
    expect(allTasks.some((t) => t.id.startsWith('reheat:'))).toBe(false);

    // Date & time formatting upgraded
    const dayZero = plan.days.find((d) => d.dayOffset === 0)!;
    expect(dayZero.isoDate).toBe('2026-11-26');
    expect(dayZero.relativeLabel).toBe('Day of');
    expect(dayZero.windows.some((w) => /PM|AM/i.test(w.label))).toBe(true);

    // Cool-completely Apple Pie shifts safely on Day 0 to clear 425°F Brussels Sprouts
    expect(pieBake?.reasons.some((r) => r.kind === 'oven-shifted')).toBe(true);
    // Hot Potato Gratin (no rest/cool headroom) flags an honest Oven clash instead of shifting early
    expect(gratinBake?.conflict?.kind).toBe('oven-temp');
  });

  it('uses flexible rest headroom so a 3–4 hr cook + 30–75 min rest Prime Rib schedules 3–4 hr ahead and lets high-heat sides overlap during rest', () => {
    const primeRib = makeRecipe(
      'r-rib',
      'Prime Rib Roast',
      [
        makeGroup(
          'g-roast',
          'Slow Roast & Rest',
          'Roast at 200°F for 3 to 4 hours. Tent and rest 30 to 75 minutes.',
        ),
      ],
      ['oven'],
    );
    const soloPlan = buildPrepPlan({
      items: [{ recipe: primeRib, scale: 1 }],
      serveDate: '2026-12-25',
      serveTime: '19:00',
    });
    const day0 = soloPlan.days.find((d) => d.dayOffset === 0)!;
    expect(day0.windows).toHaveLength(1);
    const win = day0.windows[0];
    // Earliest single-step ranged window labels itself directly ("Between 2:45 PM and 3:30 PM")
    expect(win.id).toBe('day0:hr3');
    expect(win.label).toMatch(/^Between 2:45\s*PM and 3:30\s*PM$/i);
    expect(win.tasks[0].startMinutesBeforeServe).toBe(240);
    expect(win.tasks[0].startRangeMinBefore).toBe(210);
    expect(win.tasks[0].startRangeMaxBefore).toBe(255);

    // A 35-min 425°F side dish overlaps inside Prime Rib's 30–75 min rest window with zero oven clash
    const hotSide = makeRecipe(
      'r-side',
      'Roasted Carrots',
      [makeGroup('g-carrots', 'Roast Carrots', 'Roast at 425°F for 35 minutes and serve immediately.')],
      ['oven'],
    );
    const pairedPlan = buildPrepPlan({
      items: [
        { recipe: primeRib, scale: 1 },
        { recipe: hotSide, scale: 1 },
      ],
      serveDate: '2026-12-25',
      serveTime: '19:00',
    });
    expect(pairedPlan.conflictCount).toBe(0);
    const allTasks = pairedPlan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    const ribTask = allTasks.find((t) => t.id === 'r-rib:g-roast')!;
    // Prime Rib shifts just 15 min earlier (total rest = 45 min <= 75 min max) so carrots roast during rest
    expect(ribTask.startMinutesBeforeServe).toBe(255);
  });

  it('never moves a Prime Rib roast to the day before or fabricates a reheat step', () => {
    const primeRib = makeRecipe(
      'r-rib',
      'Prime Rib Roast',
      [
        makeGroup(
          'g-roast',
          'Roast Prime Rib',
          'Rub prime rib with herb butter and roast at 250°F for 3 hours. Rest 30 minutes before slicing. Leftovers keep in the fridge for 4 days.',
          '6 lb prime rib\n4 tbsp herb butter',
        ),
      ],
      ['oven'],
    );

    const plan = buildPrepPlan({
      items: [
        { recipe: primeRib, scale: 1 },
        { recipe: sprouts, scale: 1 },
      ],
      serveDate: '2026-12-25',
      serveTime: '18:00',
    });

    const allTasks = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    expect(allTasks).toHaveLength(2);
    expect(allTasks.every((t) => t.dayOffset === 0)).toBe(true);
    expect(allTasks.some((t) => t.id.startsWith('reheat:'))).toBe(false);
  });

  it('flags oven clash for hot dishes without rest/cool headroom and exposes suggested offset', () => {
    const plan = buildPrepPlan({
      items: [
        { recipe: gratin, scale: 1 },
        { recipe: sprouts, scale: 1 },
      ],
    });

    const allTasks = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    expect(allTasks.some((t) => t.conflict?.kind === 'oven-temp')).toBe(true);
    expect(plan.conflictCount).toBeGreaterThanOrEqual(1);
    const conflicting = allTasks.find((t) => t.conflict?.kind === 'oven-temp')!;
    expect(conflicting.conflict?.suggestedMinutesBeforeServe).toBeGreaterThan(0);
  });

  it('marks compatible oven temperatures within 25°F as shared oven without conflict', () => {
    const bake350 = makeRecipe('r-a', 'Dish A', [
      makeGroup('g1', 'Bake A', 'Bake at 350°F for 40 minutes.'),
    ]);
    const bake375 = makeRecipe('r-b', 'Dish B', [
      makeGroup('g1', 'Bake B', 'Bake at 375°F for 40 minutes.'),
    ]);

    const plan = buildPrepPlan({
      items: [
        { recipe: bake350, scale: 1 },
        { recipe: bake375, scale: 1 },
      ],
    });
    const tasks = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    expect(plan.conflictCount).toBe(0);
    expect(tasks.some((t) => t.reasons.some((r) => r.kind === 'oven-shared'))).toBe(
      true,
    );
  });

  it('serializes single-cook active work and interleaves during another dish inactive window', () => {
    const roast = makeRecipe('r-chicken', 'Roast Chicken', [
      makeGroup(
        'g1',
        'Season & Roast',
        'Season and truss chicken for 15 minutes, then roast at 425°F for 60 minutes.',
      ),
    ]);
    const salad = makeRecipe('r-chop', 'Green Salad', [
      makeGroup(
        'g1',
        'Chop & Toss',
        'Chop vegetables for 20 minutes and serve immediately.',
      ),
    ]);
    const glaze = makeRecipe('r-glaze', 'Pan Glaze', [
      makeGroup(
        'g1',
        'Reduce & Whisk',
        'Whisk and reduce pan glaze actively for 15 minutes and serve immediately.',
      ),
    ]);

    const plan = buildPrepPlan({
      items: [
        { recipe: roast, scale: 1 },
        { recipe: salad, scale: 1 },
        { recipe: glaze, scale: 1 },
      ],
    });
    const tasks = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    const saladTask = tasks.find((t) => t.id === 'r-chop:g1')!;
    const glazeTask = tasks.find((t) => t.id === 'r-glaze:g1')!;

    // Active intervals of salad & glaze must not overlap
    const roastTask = tasks.find((t) => t.id === 'r-chicken:g1')!;
    const roastWaitStart =
      roastTask.startMinutesBeforeServe! - roastTask.activeMinutes;
    const roastWaitEnd =
      roastWaitStart - (roastTask.inactiveMinutes + roastTask.restMinutes);
    const sStart = saladTask.startMinutesBeforeServe!;
    const sEnd = sStart - saladTask.activeMinutes;
    const gStart = glazeTask.startMinutesBeforeServe!;
    const gEnd = gStart - glazeTask.activeMinutes;
    expect(sStart <= gEnd || gStart <= sEnd).toBe(true);

    // At least one active dish interleaves during the chicken's 60-min inactive roast
    // without emitting any "While waiting" reason tag
    expect(
      [
        [sStart, sEnd],
        [gStart, gEnd],
      ].some(([a, b]) => a > roastWaitEnd && b < roastWaitStart),
    ).toBe(true);
    expect(
      tasks.some((t) =>
        t.reasons.some((r) => /while waiting/i.test(r.label)),
      ),
    ).toBe(false);
  });

  it('handles single-group and last-group overnight waits cleanly (Day -1)', () => {
    const oats = makeRecipe('r-oats', 'Overnight Oats', [
      makeGroup('g1', 'Soak', 'Combine oats and milk and refrigerate overnight.'),
    ]);
    const plan = buildPrepPlan({ items: [{ recipe: oats, scale: 1 }] });
    const task = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks))[0];
    expect(task.dayOffset).toBe(-1);
  });

  it('moves explicitly make-ahead storable-and-reheatable dishes ahead without fabricating a reheat step', () => {
    const braise = makeRecipe('r-braise', 'Braised Short Ribs', [
      makeGroup(
        'g1',
        'Braise Ribs',
        'Braise at 325°F for 2 hours 30 minutes. Can be stored up to 2 days ahead and reheated before serving.',
      ),
      makeGroup('g2', 'Garnish', 'Top with chopped parsley.', '2 tbsp parsley, chopped'),
    ]);
    const plan = buildPrepPlan({
      items: [
        { recipe: braise, scale: 1 },
        { recipe: sprouts, scale: 1 },
      ],
    });
    const allTasks = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    expect(allTasks.find((t) => t.id === 'r-braise:g1')?.dayOffset).toBe(-1);
    expect(allTasks.some((t) => t.id.startsWith('reheat:'))).toBe(false);
  });

  it('enforces user day & window overrides and dependency clamping without adding Pinned or Moved tags', () => {
    let meal: MealRecord = {
      id: 'm1',
      updatedAt: 1,
      name: 'Dinner',
      items: [
        { recipeId: gratin.id, scale: 1, addedAt: 1 },
        { recipeId: sprouts.id, scale: 1, addedAt: 2 },
      ],
      checkedShopKeys: [],
    };

    meal = setMealOverride(meal, gratin, 'r-gratin:g-bake', { dayOffset: -2 });
    const plan = buildPrepPlan({
      items: [
        { recipe: gratin, scale: 1 },
        { recipe: sprouts, scale: 1 },
      ],
      plan: meal.plan,
    });
    const tasks = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    const sliceTask = tasks.find((t) => t.id === 'r-gratin:g-slice')!;
    const bakeTask = tasks.find((t) => t.id === 'r-gratin:g-bake')!;
    expect(bakeTask.dayOffset).toBe(-2);
    expect(bakeTask.overridden).toBe(true);
    expect(bakeTask.reasons.some((r) => /pin|mov/i.test(r.label))).toBe(false);
    expect(sliceTask.dayOffset).toBeLessThanOrEqual(-2);

    // Move a Day-0 step into the 2–3 hr window using WINDOW_PIN_MINUTES
    meal = setMealOverride(meal, sprouts, 'r-sprouts:g-roast', {
      dayOffset: 0,
      minutesBeforeServe: WINDOW_PIN_MINUTES.hr2,
    });
    const movedPlan = buildPrepPlan({
      items: [
        { recipe: gratin, scale: 1 },
        { recipe: sprouts, scale: 1 },
      ],
      plan: meal.plan,
    });
    const day0 = movedPlan.days.find((d) => d.dayOffset === 0)!;
    const hr2Window = day0.windows.find((w) => w.id === 'day0:hr2');
    expect(hr2Window?.tasks.some((t) => t.id === 'r-sprouts:g-roast')).toBe(true);
  });

  it('does not aggressively move simple 1-recipe dinners off Day 0 and handles untimed recipes cleanly', () => {
    const simple = makeRecipe('r-simple', 'Pasta Sauce', [
      makeGroup('g1', 'Prep', 'Dice onion and mince garlic.', '1 onion, diced\n2 cloves garlic, minced'),
      makeGroup('g2', 'Simmer', 'Simmer tomatoes for 20 minutes.'),
    ]);
    const plan = buildPrepPlan({ items: [{ recipe: simple, scale: 1 }] });
    expect(plan.days).toHaveLength(1);
    expect(plan.days[0].dayOffset).toBe(0);

    const untimed = makeRecipe('r-untimed', 'Mystery Dish', [
      makeGroup('g1', 'Do thing', 'Mix everything together.'),
    ]);
    const uPlan = buildPrepPlan({
      items: [{ recipe: untimed, scale: 1 }],
    });
    expect(uPlan.totalTasks).toBe(1);
    expect(uPlan.days[0].dayOffset).toBe(0);
  });

  it('prunes removed recipes while preserving valid reheat synthetic keys and sanitizes malformed plan data', () => {
    let meal: MealRecord = {
      id: 'm1',
      updatedAt: 1,
      name: 'Dinner',
      serveDate: '2026-11-26',
      serveTime: '18:00',
      items: [{ recipeId: gratin.id, scale: 1, addedAt: 1 }],
      checkedShopKeys: [],
      plan: {
        strategy: 'auto',
        overrides: {
          'r-gratin:g-bake': { dayOffset: -1 },
          'reheat:r-gratin:g-bake': { dismissed: true },
          'r-removed:g1': { dayOffset: -1 },
          'reheat:r-removed:g1': { dismissed: true },
        },
        checkedSyntheticIds: ['reheat:r-gratin:g-bake', 'reheat:r-removed:g1'],
      },
    };

    const pruned = pruneMealPlan(meal, [gratin]);
    expect(Object.keys(pruned.plan?.overrides ?? {}).sort()).toEqual([
      'r-gratin:g-bake',
      'reheat:r-gratin:g-bake',
    ]);
    expect(pruned.plan?.checkedSyntheticIds).toEqual(['reheat:r-gratin:g-bake']);

    // Mutators delete cleared date/time cleanly
    meal = setMealDateTime(meal, { serveDate: '', serveTime: '19:00' });
    expect('serveDate' in meal).toBe(false);
    expect(meal.serveTime).toBe('19:00');

    // Malformed imported plan does not crash
    expect(normalizeMealPlan('corrupt')).toEqual({});
    expect(normalizeMealPlan({ strategy: 'bad', overrides: null })).toEqual({});
  });

  it('keeps prerequisite steps ahead of overnight waits on earlier days and respects upstream pins', () => {
    const marinated = makeRecipe('r-mar', 'Marinated Chicken', [
      makeGroup('g-mix', 'Whisk Marinade', 'Whisk garlic, lemon, and herbs for 5 minutes.'),
      makeGroup(
        'g-soak',
        'Marinate Overnight',
        'Coat chicken and refrigerate overnight.',
      ),
      makeGroup('g-grill', 'Grill', 'Grill 15 minutes and serve immediately.'),
    ]);

    const plan = buildPrepPlan({
      items: [
        { recipe: marinated, scale: 1 },
        { recipe: pie, scale: 1 },
      ],
    });
    const dayBefore = plan.days.find((d) => d.dayOffset === -1)!;
    const waitWin = dayBefore.windows.find((w) => w.id === 'day-1:wait')!;
    const ids = waitWin.tasks.map((t) => t.id);
    // Prerequisite Whisk Marinade must appear BEFORE Marinate Overnight in the same window
    expect(ids.indexOf('r-mar:g-mix')).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf('r-mar:g-mix')).toBeLessThan(ids.indexOf('r-mar:g-soak'));

    // Upstream pin to Day 0 is not silently moved earlier by unpinned downstream wait
    const pinnedPlan = buildPrepPlan({
      items: [{ recipe: marinated, scale: 1 }],
      plan: { overrides: { 'r-mar:g-mix': { dayOffset: 0 } } },
    });
    const pinnedTasks = pinnedPlan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    expect(pinnedTasks.find((t) => t.id === 'r-mar:g-mix')?.dayOffset).toBe(0);
    expect(pinnedTasks.find((t) => t.id === 'r-mar:g-soak')?.dayOffset).toBe(0);

    // Pulling a sibling from Day 0 (with minutesBeforeServe) to Day -1 strips stale Day-0 time
    let meal: MealRecord = {
      id: 'm2',
      updatedAt: 1,
      name: 'Meal',
      items: [{ recipeId: gratin.id, scale: 1, addedAt: 1 }],
      checkedShopKeys: [],
      plan: {
        overrides: {
          'r-gratin:g-slice': { dayOffset: 0, minutesBeforeServe: 90 },
        },
      },
    };
    meal = setMealOverride(meal, gratin, 'r-gratin:g-bake', { dayOffset: -1 });
    expect(meal.plan?.overrides?.['r-gratin:g-slice']).toEqual({ dayOffset: -1 });
  });

  it('forwards restMinMinutes, restMaxMinutes, and inactiveKind onto PrepTask outputs', () => {
    const roast = makeRecipe(
      'r-roast-meta',
      'Roast Chicken',
      [
        makeGroup(
          'g-roast',
          'Roast & Rest',
          'Roast at 400°F for 60 minutes. Rest 15 to 30 minutes before carving.',
        ),
      ],
      ['oven'],
    );
    const plan = buildPrepPlan({ items: [{ recipe: roast, scale: 1 }] });
    const task = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks))[0];
    expect(task.inactiveKind).toBe('oven');
    expect(task.restMinMinutes).toBe(15);
    expect(task.restMaxMinutes).toBe(30);
  });

  it('reorders tasks up and down within Day-of and earlier-day windows while preserving day/time overrides', () => {
    const dishA = makeRecipe('r-a', 'Apple Tart', [
      makeGroup('g-a', 'Bake Tart', 'Bake at 350°F for 40 minutes.'),
    ]);
    const dishB = makeRecipe('r-b', 'Berry Crisp', [
      makeGroup('g-b', 'Bake Crisp', 'Bake at 350°F for 35 minutes.'),
    ]);

    let meal: MealRecord = {
      id: 'm-order',
      updatedAt: 1,
      name: 'Dessert',
      items: [
        { recipeId: dishA.id, scale: 1, addedAt: 1 },
        { recipeId: dishB.id, scale: 1, addedAt: 2 },
      ],
      checkedShopKeys: [],
    };

    const initialPlan = buildPrepPlan({
      items: [
        { recipe: dishA, scale: 1 },
        { recipe: dishB, scale: 1 },
      ],
      plan: meal.plan,
    });
    const finalWin = initialPlan.days[0].windows[0];
    expect(finalWin.tasks.map((t) => t.id)).toEqual(['r-a:g-a', 'r-b:g-b']);

    // Move Berry Crisp up ahead of Apple Tart
    meal = reorderMealWindowTasks(
      meal,
      finalWin.tasks.map((t) => t.id),
      'r-b:g-b',
      'up',
    );
    expect(normalizeMealPlan(meal.plan).overrides).toEqual({
      'r-b:g-b': { order: 0 },
      'r-a:g-a': { order: 1 },
    });

    const reorderedPlan = buildPrepPlan({
      items: [
        { recipe: dishA, scale: 1 },
        { recipe: dishB, scale: 1 },
      ],
      plan: meal.plan,
    });
    expect(reorderedPlan.days[0].windows[0].tasks.map((t) => t.id)).toEqual([
      'r-b:g-b',
      'r-a:g-a',
    ]);

    // Move both to Day -1, reorder them there, and verify dayOffset stays preserved
    meal = setMealOverride(meal, dishA, 'r-a:g-a', { dayOffset: -1 });
    meal = setMealOverride(meal, dishB, 'r-b:g-b', { dayOffset: -1 });
    // Moving to a new day clears stale order from Day 0
    expect(meal.plan?.overrides?.['r-a:g-a']).toEqual({ dayOffset: -1 });

    const earlierPlan = buildPrepPlan({
      items: [
        { recipe: dishA, scale: 1 },
        { recipe: dishB, scale: 1 },
      ],
      plan: meal.plan,
    });
    const earlierIds = earlierPlan.days[0].windows[0].tasks.map((t) => t.id);
    expect(earlierIds).toEqual(['r-a:g-a', 'r-b:g-b']);

    meal = reorderMealWindowTasks(meal, earlierIds, 'r-a:g-a', 'down');
    expect(meal.plan?.overrides?.['r-a:g-a']).toEqual({ dayOffset: -1, order: 1 });
    expect(meal.plan?.overrides?.['r-b:g-b']).toEqual({ dayOffset: -1, order: 0 });

    const earlierReordered = buildPrepPlan({
      items: [
        { recipe: dishA, scale: 1 },
        { recipe: dishB, scale: 1 },
      ],
      plan: meal.plan,
    });
    expect(earlierReordered.days[0].windows[0].tasks.map((t) => t.id)).toEqual([
      'r-b:g-b',
      'r-a:g-a',
    ]);
  });

  it('pulls steps 1-3 ahead when step 4 moves to 2-3 hr before, clears conflicting pins/orders, and blocks inverting same-recipe steps', () => {
    const fourStep = makeRecipe('r-x', 'Recipe X', [
      makeGroup('s1', 'Step 1', 'Chop aromatics for 15 minutes.'),
      makeGroup('s2', 'Step 2', 'Saute aromatics for 15 minutes.'),
      makeGroup('s3', 'Step 3', 'Simmer sauce for 15 minutes.'),
      makeGroup('s4', 'Step 4', 'Finish and glaze for 15 minutes.'),
    ]);
    const side = makeRecipe('r-y', 'Side Y', [
      makeGroup('y1', 'Toss Side', 'Toss greens for 10 minutes.'),
    ]);

    // Start with previously pinned later times + stale inverted manual orders on steps 1–3
    let meal: MealRecord = {
      id: 'm-deps',
      updatedAt: 1,
      name: 'Four Step Dinner',
      items: [
        { recipeId: fourStep.id, scale: 1, addedAt: 1 },
        { recipeId: side.id, scale: 1, addedAt: 2 },
      ],
      checkedShopKeys: [],
      plan: {
        overrides: {
          'r-x:s1': { dayOffset: 0, minutesBeforeServe: WINDOW_PIN_MINUTES.final, order: 3 },
          'r-x:s2': { dayOffset: 0, minutesBeforeServe: WINDOW_PIN_MINUTES.final, order: 2 },
          'r-x:s3': { dayOffset: 0, minutesBeforeServe: WINDOW_PIN_MINUTES.final, order: 1 },
          'r-x:s4': { dayOffset: 0, minutesBeforeServe: WINDOW_PIN_MINUTES.finish, order: 0 },
        },
      },
    };

    // Move Step 4 to 2–3 hr before (150 min)
    meal = setMealOverride(meal, fourStep, 'r-x:s4', {
      dayOffset: 0,
      minutesBeforeServe: WINDOW_PIN_MINUTES.hr2,
    });

    // Conflicting later pins and stale orders on steps 1–3 are cleared
    expect(meal.plan?.overrides?.['r-x:s1']?.minutesBeforeServe).toBeUndefined();
    expect(meal.plan?.overrides?.['r-x:s2']?.minutesBeforeServe).toBeUndefined();
    expect(meal.plan?.overrides?.['r-x:s3']?.minutesBeforeServe).toBeUndefined();
    expect(meal.plan?.overrides?.['r-x:s1']?.order).toBeUndefined();

    const plan = buildPrepPlan({
      items: [
        { recipe: fourStep, scale: 1 },
        { recipe: side, scale: 1 },
      ],
      plan: meal.plan,
    });
    const ordered = plan.days.flatMap((d) => d.windows.flatMap((w) => w.tasks));
    const recipeXTasks = ordered.filter((t) => t.entryKey === 'r-x');
    expect(recipeXTasks.map((t) => t.groupId)).toEqual(['s1', 's2', 's3', 's4']);
    // Strictly chronological start times: s1 > s2 > s3 > s4 (minutes before serve)
    expect(recipeXTasks[3].startMinutesBeforeServe).toBe(WINDOW_PIN_MINUTES.hr2);
    expect(recipeXTasks[2].startMinutesBeforeServe!).toBeGreaterThanOrEqual(
      recipeXTasks[3].startMinutesBeforeServe! + 15,
    );
    expect(recipeXTasks[1].startMinutesBeforeServe!).toBeGreaterThanOrEqual(
      recipeXTasks[2].startMinutesBeforeServe! + 15,
    );
    expect(recipeXTasks[0].startMinutesBeforeServe!).toBeGreaterThanOrEqual(
      recipeXTasks[1].startMinutesBeforeServe! + 15,
    );

    // Even with stale/corrupted direct overrides (without going through setMealOverride),
    // solver + window topological sort still preserve s1 -> s2 -> s3 -> s4!
    const corruptedPlan = buildPrepPlan({
      items: [{ recipe: fourStep, scale: 1 }],
      plan: {
        overrides: {
          'r-x:s1': { dayOffset: 0, minutesBeforeServe: 30, order: 3 },
          'r-x:s2': { dayOffset: 0, minutesBeforeServe: 45, order: 2 },
          'r-x:s3': { dayOffset: 0, minutesBeforeServe: 60, order: 1 },
          'r-x:s4': { dayOffset: 0, minutesBeforeServe: WINDOW_PIN_MINUTES.hr2, order: 0 },
        },
      },
    });
    const corruptedOrdered = corruptedPlan.days.flatMap((d) =>
      d.windows.flatMap((w) => w.tasks),
    );
    expect(corruptedOrdered.map((t) => t.groupId)).toEqual(['s1', 's2', 's3', 's4']);

    // Reordering blocks swapping two adjacent steps of the same recipe,
    // while allowing interleaving with another recipe in the same window.
    expect(canSwapWindowTasks('r-x:s3', 'r-x:s4')).toBe(false);
    expect(canSwapWindowTasks('r-x:s3', 'r-y:y1')).toBe(true);
    const sameRecipeWindow = ['r-x:s2', 'r-x:s3', 'r-x:s4'];
    const unchanged = reorderMealWindowTasks(meal, sameRecipeWindow, 'r-x:s4', 'up');
    expect(unchanged).toBe(meal);

    const mixedWindow = ['r-x:s3', 'r-y:y1', 'r-x:s4'];
    const interleaved = reorderMealWindowTasks(meal, mixedWindow, 'r-x:s4', 'up');
    expect(interleaved.plan?.overrides?.['r-x:s4']?.order).toBe(1);
    expect(interleaved.plan?.overrides?.['r-y:y1']?.order).toBe(2);
    expect(interleaved.plan?.overrides?.['r-x:s3']?.order).toBe(0);
  });
});
