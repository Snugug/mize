import { expect, test, type Page } from '@playwright/test';

const MEAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const R_TURKEY = '11111111-1111-4111-8111-111111111111';
const R_GRATIN = '22222222-2222-4222-8222-222222222222';
const R_SPROUTS = '33333333-3333-4333-8333-333333333333';

async function seedHolidayMeal(page: Page): Promise<void> {
  await page.goto('/meals');
  await page.waitForSelector('h1');

  await page.evaluate(
    async ({ mealId, rTurkey, rGratin, rSprouts }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('mize-recipes');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      const tx = db.transaction(['recipes', 'meals'], 'readwrite');
      const recipes = tx.objectStore('recipes');
      const meals = tx.objectStore('meals');

      recipes.put({
        id: rTurkey,
        updatedAt: Date.now(),
        name: 'Roast Turkey',
        source: 'Test',
        yield: { min: 8, unit: 'servings' },
        difficulty: 'hard',
        equipment: ['oven'],
        rating: 5,
        favorite: true,
        groups: [
          {
            id: 'g-brine',
            title: 'Dry Brine',
            ingredients: [
              {
                id: 'ing-t1',
                raw: '12 lb turkey',
                amount: { min: 12 },
                unit: 'lb',
                name: 'turkey',
                canonicalKey: 'turkey',
                scalable: true,
              },
              {
                id: 'ing-t2',
                raw: '3 tbsp kosher salt',
                amount: { min: 3 },
                unit: 'tbsp',
                name: 'kosher salt',
                canonicalKey: 'kosher salt',
                scalable: true,
              },
            ],
            procedure:
              'Pat turkey completely dry.\nRub generously with salt and refrigerate uncovered for 24 hours to 3 days.',
            times: {
              active: { minMinutes: 15 },
              inactive: { minMinutes: 1440, maxMinutes: 4320 },
            },
          },
          {
            id: 'g-roast',
            title: 'Roast & Rest',
            ingredients: [],
            procedure:
              'Roast at 325°F for 2 hours 30 minutes.\nRest 30 minutes before carving.',
            times: {
              inactive: { minMinutes: 150 },
              rest: { minMinutes: 30 },
            },
          },
        ],
      });

      recipes.put({
        id: rGratin,
        updatedAt: Date.now(),
        name: 'Potato Gratin',
        source: 'Test',
        yield: { min: 6, unit: 'servings' },
        difficulty: 'medium',
        equipment: ['oven'],
        rating: 4,
        favorite: false,
        groups: [
          {
            id: 'g-slice',
            title: 'Slice & Layer',
            ingredients: [
              {
                id: 'ing-g1',
                raw: '3 lb Yukon Gold potatoes, peeled and thinly sliced',
                amount: { min: 3 },
                unit: 'lb',
                name: 'Yukon Gold potatoes',
                prep: 'peeled and thinly sliced',
                canonicalKey: 'yukon gold potatoes',
                scalable: true,
              },
            ],
            procedure:
              'Peel and slice potatoes thinly.\nLayer in buttered baking dish with cream.',
            times: { active: { minMinutes: 20 } },
          },
          {
            id: 'g-bake',
            title: 'Bake Gratin',
            ingredients: [],
            procedure: 'Bake at 350°F for 60 minutes until bubbling and golden.',
            times: { inactive: { minMinutes: 60 } },
          },
        ],
      });

      recipes.put({
        id: rSprouts,
        updatedAt: Date.now(),
        name: 'Roasted Brussels Sprouts',
        source: 'Test',
        yield: { min: 6, unit: 'servings' },
        difficulty: 'easy',
        equipment: ['oven'],
        rating: 4,
        favorite: false,
        groups: [
          {
            id: 'g-sprouts',
            title: 'High-Heat Roast',
            ingredients: [
              {
                id: 'ing-s1',
                raw: '2 lb brussels sprouts, halved',
                amount: { min: 2 },
                unit: 'lb',
                name: 'brussels sprouts',
                prep: 'halved',
                canonicalKey: 'brussels sprouts',
                scalable: true,
              },
            ],
            procedure:
              'Toss sprouts with oil and salt.\nRoast at 425°F for 25 minutes and serve immediately.',
            times: {
              active: { minMinutes: 10 },
              inactive: { minMinutes: 25 },
            },
          },
        ],
      });

      meals.put({
        id: mealId,
        updatedAt: Date.now(),
        name: 'Holiday Feast',
        items: [
          { recipeId: rTurkey, scale: 1, addedAt: 1 },
          { recipeId: rGratin, scale: 2, addedAt: 2 },
          { recipeId: rSprouts, scale: 1, addedAt: 3 },
        ],
        checkedShopKeys: [],
      });

      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    {
      mealId: MEAL_ID,
      rTurkey: R_TURKEY,
      rGratin: R_GRATIN,
      rSprouts: R_SPROUTS,
    },
  );
}

test('automatic Prep Plan groups by day & windows, upgrades with optional meal date/time, syncs with Cook view, and supports overrides', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 860 });
  await seedHolidayMeal(page);

  await page.goto(`/meal/${MEAL_ID}?mode=plan`);
  await expect(page.getByRole('heading', { name: 'Prep Plan' })).toBeVisible();

  // Multi-day grouping works immediately without setting date/time
  // Dry Brine (24 hr to 3 days -> p80 = 3 days before)
  await expect(page.getByRole('heading', { name: '3 days before' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Day of' })).toBeVisible();
  await expect(page.getByText('Dry Brine')).toBeVisible();
  await expect(page.getByText('1 day–3 days')).toBeVisible();
  await expect(page.getByText('High-Heat Roast')).toBeVisible();
  // No Auto/Simple strategy toggle
  await expect(page.getByRole('button', { name: 'Auto' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Simple' })).toHaveCount(0);
  // Prep steps do not show a scale pill (scale is already applied to ingredients/timing)
  await expect(page.locator('.scale-pill')).toHaveCount(0);
  const gratinSliceCard = page.locator('.task-card', { hasText: 'Slice & Layer' });
  await gratinSliceCard.locator('.task-toggle').click();
  await expect(gratinSliceCard).toContainText('6 lb');
  await gratinSliceCard.locator('.task-toggle').click();

  // Optional serve date & time upgrade day headers + clock windows and persist across reload
  const dateInput = page.getByLabel('Serve date');
  const timeInput = page.getByLabel('Serve time');
  await dateInput.fill('2026-11-26');
  await timeInput.fill('18:00');
  await expect(page.getByRole('heading', { name: /Mon, Nov 23/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Thu, Nov 26/ })).toBeVisible();
  await expect(page.locator('.win-title', { hasText: /PM/ }).first()).toBeVisible();
  await expect(page.locator('.start-cue')).toHaveCount(0);

  await page.reload();
  await expect(page.getByLabel('Serve date')).toHaveValue('2026-11-26');
  await expect(page.getByLabel('Serve time')).toHaveValue('18:00');

  // Verify Meals list displays the optional meal date/time summary & Prep Plan link
  await page.goto('/meals');
  await expect(page.locator('.meal-when', { hasText: /Nov 26/ })).toBeVisible();
  await page.getByRole('link', { name: 'Prep Plan for Holiday Feast' }).click();
  await expect(page.getByRole('heading', { name: 'Prep Plan' })).toBeVisible();

  // Expand Dry Brine card (checking header zero-layout-shift) & check off 1 of 2 lines
  const brineCard = page.locator('.task-card', { hasText: 'Dry Brine' });
  const brineHead = brineCard.locator('.task-head');
  const headBeforeExpand = await brineHead.boundingBox();
  const brineToggle = brineCard.locator('.task-toggle');
  await brineToggle.click();
  await expect(brineToggle).toHaveAttribute('aria-expanded', 'true');
  const headAfterExpand = await brineHead.boundingBox();
  expect(Math.abs(headAfterExpand!.height - headBeforeExpand!.height)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(headAfterExpand!.width - headBeforeExpand!.width)).toBeLessThanOrEqual(0.5);

  await brineCard.getByLabel('Pat turkey completely dry.').check();
  await expect(brineCard.locator('.step-frac')).toHaveText('1/2');
  const isIndeterminate = await brineCard
    .locator('.task-check-wrap input[type="checkbox"]')
    .evaluate((el) => (el as HTMLInputElement).indeterminate);
  expect(isIndeterminate).toBe(true);

  // Switch to Roast Turkey in Cook view — exact same line must already be checked!
  await brineCard.getByRole('button', { name: 'Open Roast Turkey in Cook view' }).click();
  await expect(page.getByLabel('Pat turkey completely dry.')).toBeChecked();

  // Check the second line in Cook view -> return to Prep Plan -> Dry Brine must be complete!
  await page
    .getByLabel(
      'Rub generously with salt and refrigerate uncovered for 24 hours to 3 days.',
    )
    .check();
  await page.getByRole('button', { name: 'Prep Plan' }).click();
  const brineCheckAfter = page
    .locator('.task-card', { hasText: 'Dry Brine' })
    .locator('.task-check-wrap input[type="checkbox"]');
  await expect(brineCheckAfter).toBeChecked();

  // Override popover: move Bake Gratin to Day -2 -> verify persistence, focus restoration, no Pinned/Moved chip, and no Reset button
  const gratinBakeCard = page.locator('.task-card', { hasText: 'Bake Gratin' });
  const tuneBtn = gratinBakeCard.locator('[data-task-tune]');
  await tuneBtn.click();
  await page.locator('.tune-pop:popover-open button', { hasText: /24/ }).click();
  await expect(page.getByRole('heading', { name: /Tue, Nov 24/ })).toBeVisible();
  await expect(page.locator('.meta-chip', { hasText: /Pinned|Moved/i })).toHaveCount(0);
  await expect(page.locator('.prep-plan').getByRole('button', { name: /Reset/i })).toHaveCount(0);
  const focusedAttr = await page.evaluate(() =>
    document.activeElement?.getAttribute('data-task-tune'),
  );
  expect(focusedAttr).toBe(`${R_GRATIN}:g-bake`);

  await page.reload();
  await expect(page.getByRole('heading', { name: /Tue, Nov 24/ })).toBeVisible();

  // Move Bake Gratin back to Day of (Thu 26)
  await page
    .locator('.task-card', { hasText: 'Bake Gratin' })
    .locator('[data-task-tune]')
    .click();
  await page.locator('.tune-pop:popover-open button', { hasText: /26/ }).click();
  await expect(page.getByRole('heading', { name: /Tue, Nov 24/ })).toHaveCount(0);

  // Hot Potato Gratin (350°F) + Roasted Brussels Sprouts (425°F) surface an explicit Oven clash notice
  await expect(page.locator('.conflict-chip', { hasText: 'Oven clash' }).first()).toBeVisible();

  // Reorder tasks within the Final hour window via Move up / Move down in the timing popover
  const finalWindow = page.locator('.prep-window').filter({ hasText: 'Bake Gratin' });
  await expect(finalWindow.locator('.task-title')).toHaveText([
    'Bake Gratin',
    'High-Heat Roast',
  ]);

  // First item in window has Move up disabled and Move down enabled
  await finalWindow.locator('.task-card', { hasText: 'Bake Gratin' }).locator('[data-task-tune]').click();
  await expect(page.locator('.tune-pop:popover-open').getByRole('button', { name: 'Move up' })).toBeDisabled();
  await page.locator('.tune-pop:popover-open').getByRole('button', { name: 'Move down' }).click();
  await expect(finalWindow.locator('.task-title')).toHaveText([
    'High-Heat Roast',
    'Bake Gratin',
  ]);

  // Persists custom list order across reload
  await page.reload();
  const finalWindowAfterReload = page.locator('.prep-window').filter({ hasText: 'Bake Gratin' });
  await expect(finalWindowAfterReload.locator('.task-title')).toHaveText([
    'High-Heat Roast',
    'Bake Gratin',
  ]);

  // Move Bake Gratin back up
  await finalWindowAfterReload.locator('.task-card', { hasText: 'Bake Gratin' }).locator('[data-task-tune]').click();
  await expect(page.locator('.tune-pop:popover-open').getByRole('button', { name: 'Move down' })).toBeDisabled();
  await page.locator('.tune-pop:popover-open').getByRole('button', { name: 'Move up' }).click();
  await expect(finalWindowAfterReload.locator('.task-title')).toHaveText([
    'Bake Gratin',
    'High-Heat Roast',
  ]);

  // Moving Step 2 (Bake Gratin) to 2–3 hr before must pull Step 1 (Slice & Layer) before it,
  // and Bake Gratin cannot be reordered above Slice & Layer in the same window.
  await finalWindowAfterReload.locator('.task-card', { hasText: 'Bake Gratin' }).locator('[data-task-tune]').click();
  await page.locator('.tune-pop:popover-open').getByRole('button', { name: '2–3 hr' }).click();

  const day0Titles = await page
    .locator('.prep-day', { hasText: /Day of/i })
    .locator('.task-title')
    .allTextContents();
  expect(day0Titles.indexOf('Slice & Layer')).toBeGreaterThanOrEqual(0);
  expect(day0Titles.indexOf('Bake Gratin')).toBeGreaterThan(
    day0Titles.indexOf('Slice & Layer'),
  );

  // In the 2–3 hr window containing Slice & Layer -> Bake Gratin, Bake Gratin cannot move up past Slice & Layer
  const hr2Window = page.locator('.prep-window').filter({ hasText: 'Bake Gratin' });
  await hr2Window.locator('.task-card', { hasText: 'Bake Gratin' }).locator('[data-task-tune]').click();
  const moveUpBtn = page.locator('.tune-pop:popover-open').getByRole('button', { name: 'Move up' });
  if (await moveUpBtn.count()) {
    await expect(moveUpBtn).toBeDisabled();
  }
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('maintains zero layout shift and accessible mobile layout on 390x844', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await seedHolidayMeal(page);
  await page.goto(`/meal/${MEAL_ID}?mode=plan`);
  await expect(page.getByRole('heading', { name: 'Prep Plan' })).toBeVisible();

  // Zero horizontal overflow on mobile
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Touch target >= 44px on task checkbox wrap & tune button
  const checkBox = await page.locator('.task-check-wrap').first().boundingBox();
  expect(checkBox!.width).toBeGreaterThanOrEqual(44);
  expect(checkBox!.height).toBeGreaterThanOrEqual(44);
  const tuneBox = await page.locator('[data-task-tune]').first().boundingBox();
  expect(tuneBox!.width).toBeGreaterThanOrEqual(44);
  expect(tuneBox!.height).toBeGreaterThanOrEqual(44);

  // Date/time clear causes zero shift in meal header inputs
  const dateInput = page.getByLabel('Serve date');
  const beforeDate = await dateInput.boundingBox();
  await dateInput.fill('2026-11-26');
  const afterFill = await dateInput.boundingBox();
  expect(Math.abs(afterFill!.width - beforeDate!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(afterFill!.height - beforeDate!.height)).toBeLessThanOrEqual(0.5);

  await page.getByRole('button', { name: 'Reset date and time' }).click();
  const afterClear = await dateInput.boundingBox();
  expect(Math.abs(afterClear!.width - beforeDate!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(afterClear!.height - beforeDate!.height)).toBeLessThanOrEqual(0.5);

  // Meals page uses New Meal dialog (no inline name input) with optional date & time
  await page.goto('/meals');
  await expect(page.locator('header.head input')).toHaveCount(0);
  await page.getByRole('button', { name: 'New Meal' }).click();
  const newMealDlg = page.getByRole('dialog', { name: 'New Meal' });
  await expect(newMealDlg).toBeVisible();
  await expect(newMealDlg.getByRole('button', { name: 'Create' })).toBeDisabled();
  await newMealDlg.getByLabel(/Name/).fill('New Year Brunch');
  await newMealDlg.getByLabel('Date').fill('2027-01-01');
  await newMealDlg.getByLabel('Time').fill('11:00');
  await newMealDlg.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#meal-name-input')).toHaveValue('New Year Brunch');
  await expect(page.getByLabel('Serve date')).toHaveValue('2027-01-01');
  await expect(page.getByLabel('Serve time')).toHaveValue('11:00');

  // Reopening New Meal starts clean
  await page.goto('/meals');
  await expect(page.locator('.meal-card', { hasText: 'New Year Brunch' })).toContainText(/Jan 1/);
  await page.getByRole('button', { name: 'New Meal' }).click();
  await expect(newMealDlg.getByLabel(/Name/)).toHaveValue('');
  await expect(newMealDlg.getByLabel('Date')).toHaveValue('');
  await expect(newMealDlg.getByLabel('Time')).toHaveValue('');
  await newMealDlg.getByRole('button', { name: 'Cancel' }).click();

  await page.goto(`/meal/${MEAL_ID}?mode=plan`);

  // MealRail single-row Plan/Shop/Add container-query tiers (short / long / icon-only)
  const railSummary = page.locator('.rail-summary');
  await expect(railSummary).toHaveText('Recipes');
  await railSummary.click();
  const railButtons = page.locator('.rail-actions .rail-action-btn');
  await expect(railButtons).toHaveCount(3);
  const mobileRowYs = await railButtons.evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().top)),
  );
  expect(new Set(mobileRowYs).size).toBe(1);
  await expect(railButtons.nth(0).locator('.lbl-short')).toBeVisible();
  await expect(railButtons.nth(0).locator('.lbl-long')).toBeHidden();

  await page.setViewportSize({ width: 720, height: 844 });
  await expect(railButtons.nth(0).locator('.lbl-long')).toBeVisible();
  await expect(railButtons.nth(1).locator('.lbl-long')).toBeVisible();
  await expect(railButtons.nth(2).locator('.lbl-long')).toBeVisible();
  await expect(railButtons.nth(0).locator('.lbl-short')).toBeHidden();

  // Below 4.25rem (~68px) per button, container query collapses cleanly to icon-only
  await page.locator('.rail-actions').evaluate((el) => {
    (el as HTMLElement).style.inlineSize = '180px';
  });
  await expect(railButtons.nth(0).locator('.lbl-short')).toBeHidden();
  await expect(railButtons.nth(0).locator('.lbl-long')).toBeHidden();
  await expect(railButtons.nth(0).locator('.icon')).toBeVisible();

  expect(errors).toEqual([]);
  await ctx.close();
});
