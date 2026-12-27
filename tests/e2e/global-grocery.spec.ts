import { expect, test, type Page } from '@playwright/test';

const R_PASTA = '11111111-1111-4111-8111-111111111111';
const R_BREAD = '22222222-2222-4222-8222-222222222222';
const R_SOUP = '33333333-3333-4333-8333-333333333333';
const MEAL_DINNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MEAL_BRUNCH = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

async function seedCookbook(page: Page): Promise<void> {
  await page.goto('/meals');
  await page.waitForSelector('h1');

  await page.evaluate(
    async ({ rPasta, rBread, rSoup, mealDinner, mealBrunch }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('mize-recipes');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      const tx = db.transaction(['recipes', 'meals'], 'readwrite');
      const recipes = tx.objectStore('recipes');
      const meals = tx.objectStore('meals');

      recipes.put({
        id: rPasta,
        updatedAt: Date.now(),
        name: 'Garlic Pasta',
        source: 'Test',
        yield: { min: 4, unit: 'servings' },
        difficulty: 'easy',
        equipment: ['Pot'],
        rating: 5,
        favorite: false,
        groups: [
          {
            id: 'g-pasta',
            ingredients: [
              {
                id: 'i-p1',
                raw: '4 tbsp unsalted butter',
                amount: { min: 4 },
                unit: 'tbsp',
                name: 'unsalted butter',
                canonicalKey: 'unsalted butter',
                scalable: true,
              },
              {
                id: 'i-p2',
                raw: '1 lb rigatoni',
                amount: { min: 1 },
                unit: 'lb',
                name: 'rigatoni',
                canonicalKey: 'rigatoni',
                scalable: true,
              },
            ],
            procedure: 'Boil pasta and toss with butter.',
            times: { active: { minMinutes: 15 } },
          },
        ],
      });

      recipes.put({
        id: rBread,
        updatedAt: Date.now(),
        name: 'Garlic Bread',
        source: 'Test',
        yield: { min: 4, unit: 'servings' },
        difficulty: 'easy',
        equipment: ['Oven'],
        rating: 4,
        favorite: false,
        groups: [
          {
            id: 'g-bread',
            ingredients: [
              {
                id: 'i-b1',
                raw: '2 tbsp unsalted butter',
                amount: { min: 2 },
                unit: 'tbsp',
                name: 'unsalted butter',
                canonicalKey: 'unsalted butter',
                scalable: true,
              },
              {
                id: 'i-b2',
                raw: '1 baguette',
                amount: { min: 1 },
                name: 'baguette',
                canonicalKey: 'baguette',
                scalable: true,
              },
            ],
            procedure: 'Spread butter on baguette and toast.',
            times: { active: { minMinutes: 10 } },
          },
        ],
      });

      recipes.put({
        id: rSoup,
        updatedAt: Date.now(),
        name: 'Tomato Soup',
        source: 'Test',
        yield: { min: 4, unit: 'servings' },
        difficulty: 'easy',
        equipment: ['Pot'],
        rating: 4,
        favorite: false,
        groups: [
          {
            id: 'g-soup',
            ingredients: [
              {
                id: 'i-s1',
                raw: '2 tbsp unsalted butter',
                amount: { min: 2 },
                unit: 'tbsp',
                name: 'unsalted butter',
                canonicalKey: 'unsalted butter',
                scalable: true,
              },
              {
                id: 'i-s2',
                raw: '2 cans crushed tomatoes',
                amount: { min: 2 },
                unit: 'can',
                name: 'crushed tomatoes',
                canonicalKey: 'crushed tomatoes',
                scalable: true,
              },
            ],
            procedure: 'Simmer tomatoes with butter.',
            times: { active: { minMinutes: 20 } },
          },
        ],
      });

      meals.put({
        id: mealDinner,
        updatedAt: Date.now(),
        name: 'Sunday Dinner',
        items: [{ recipeId: rBread, scale: 1, addedAt: 1, checkedShopKeys: [] }],
        checkedShopKeys: [],
      });

      meals.put({
        id: mealBrunch,
        updatedAt: Date.now(),
        name: 'Weekend Brunch',
        items: [{ recipeId: rSoup, scale: 1, addedAt: 2, checkedShopKeys: [] }],
        checkedShopKeys: [],
      });

      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    {
      rPasta: R_PASTA,
      rBread: R_BREAD,
      rSoup: R_SOUP,
      mealDinner: MEAL_DINNER,
      mealBrunch: MEAL_BRUNCH,
    },
  );
}

test('global grocery list links recipes, meal-header toggle, open-list parsed ingredients, meal+recipe filters, hide purchased, and clear list', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 860 });
  await seedCookbook(page);

  // 1. Add individual recipe (Garlic Pasta) from RecipeView hero toggle (zero shift)
  await page.goto(`/recipe/${R_PASTA}?mode=shop`);
  await expect(page.getByRole('heading', { name: 'Garlic Pasta' })).toBeVisible();

  const heroGroceryBtn = page.getByRole('button', { name: 'Add to grocery list' });
  const heroBoxBefore = await heroGroceryBtn.boundingBox();
  await heroGroceryBtn.click();
  const heroRemoveBtn = page.getByRole('button', { name: 'Remove from grocery list' });
  await expect(heroRemoveBtn).toHaveAttribute('aria-pressed', 'true');
  const heroBoxAfter = await heroRemoveBtn.boundingBox();
  expect(Math.abs(heroBoxAfter!.width - heroBoxBefore!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(heroBoxAfter!.height - heroBoxBefore!.height)).toBeLessThanOrEqual(0.5);

  // Verify /meals cards do NOT have an inclusion toggle button
  await page.goto('/meals');
  await expect(page.getByRole('button', { name: /Include .* Groceries/i })).toHaveCount(0);

  // 2. Toggle Sunday Dinner into Global Groceries via the header icon toggle next to Grocery List (zero shift, non-red espresso/gold)!
  await page.goto(`/meal/${MEAL_DINNER}?mode=shop`);
  const includeBtn = page.locator('.shop-head').getByRole('button', { name: 'Include in groceries' });
  await expect(page.locator('.list-bar').getByRole('button', { name: 'Include in groceries' })).toHaveCount(0);
  await expect(includeBtn).toHaveAttribute('aria-pressed', 'false');
  const includeBoxBefore = await includeBtn.boundingBox();
  await includeBtn.click();
  await expect(includeBtn).toHaveAttribute('aria-pressed', 'true');
  const includeBoxAfter = await includeBtn.boundingBox();
  expect(Math.abs(includeBoxAfter!.width - includeBoxBefore!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(includeBoxAfter!.height - includeBoxBefore!.height)).toBeLessThanOrEqual(0.5);
  await page.mouse.move(0, 0);
  await expect(includeBtn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(includeBtn).toHaveCSS('color', 'rgb(63, 93, 34)');

  // Add Tomato Soup to Sunday Dinner -> /grocery automatically updates
  await page.getByRole('button', { name: 'Add Recipe' }).click();
  await page.getByRole('dialog').getByLabel('Tomato Soup').check();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.shop-row', { hasText: 'crushed tomatoes' })).toBeVisible();

  // Meal Grocery List text filter + recipe filter (no duplicate chips, warm non-black active state, sticky reload persistence)
  const mealSearch = page.getByLabel('Filter groceries');
  await mealSearch.fill('tomato');
  await expect(page.locator('.shop-row')).toHaveCount(1);
  await expect(page.locator('.shop-row', { hasText: 'crushed tomatoes' })).toBeVisible();

  const mealFilterBtn = page.getByRole('button', { name: /Filter Recipes/ });
  const filterBefore = await mealFilterBtn.boundingBox();
  await mealFilterBtn.click();
  await page.locator('.rf-panel:popover-open').getByLabel('Garlic Bread').check();
  await page.keyboard.press('Escape');
  const filterAfter = await mealFilterBtn.boundingBox();
  expect(Math.abs(filterAfter!.width - filterBefore!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(filterAfter!.height - filterBefore!.height)).toBeLessThanOrEqual(0.5);
  await expect(page.getByRole('button', { name: 'Remove Garlic Bread filter' })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await expect(mealFilterBtn).toHaveCSS('background-color', 'rgb(250, 244, 232)');
  await expect(mealFilterBtn).toHaveCSS('color', 'rgb(36, 21, 11)');
  expect(
    await mealFilterBtn.evaluate((el) => getComputedStyle(el, '::before').opacity),
  ).toBe('1');

  // Reload meal page: text filter and recipe filter stick!
  await page.reload();
  await expect(page.getByLabel('Filter groceries')).toHaveValue('tomato');
  await expect(page.getByRole('button', { name: 'Filter Recipes (1 selected)' })).toBeVisible();
  await expect(page.getByText('No matching ingredients.')).toBeVisible();

  // Clear text filter; Garlic Bread filter remains active
  await page.getByLabel('Filter groceries').fill('');
  await expect(page.locator('.shop-row', { hasText: 'unsalted butter' })).toContainText('2 tbsp');
  await expect(page.locator('.shop-row', { hasText: 'crushed tomatoes' })).toHaveCount(0);

  // Check butter while filtered to Garlic Bread -> clear recipe filter via popover -> partial indeterminate + Reset enabled!
  await page.locator('.shop-row', { hasText: 'unsalted butter' }).locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Filter Recipes (1 selected)' }).click();
  await page.locator('.rf-panel:popover-open').getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('Escape');

  const mealButter = page.locator('.shop-row', { hasText: 'unsalted butter' });
  await expect(mealButter.locator('input[type="checkbox"]')).not.toBeChecked();
  const mealIndeterminate = await mealButter
    .locator('input[type="checkbox"]')
    .evaluate((el) => (el as HTMLInputElement).indeterminate);
  expect(mealIndeterminate).toBe(true);
  await expect(mealButter).toContainText('2 tbsp');
  await expect(mealButter).toContainText('purchased for Garlic Bread');
  await expect(page.getByRole('button', { name: 'Reset purchased items' })).toBeEnabled();

  // Also include Weekend Brunch so Global has 2 meals to filter by!
  await page.goto(`/meal/${MEAL_BRUNCH}?mode=shop`);
  await page.getByRole('button', { name: 'Include in groceries' }).click();
  await expect(page.getByRole('button', { name: 'Include in groceries' })).toHaveAttribute('aria-pressed', 'true');

  // 4. Open /grocery: verify no + Add Recipes / no meal picker panel; open-list + Add parses & groups ingredients!
  await page.getByRole('link', { name: 'Groceries' }).click();
  await expect(page.getByRole('heading', { name: 'Groceries' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Recipes' })).toHaveCount(0);

  const butterRow = page.locator('.shop-row', { hasText: 'unsalted butter' });
  // Remaining: Garlic Pasta (4 tbsp) + Tomato Soup in Sunday Dinner (2 tbsp) + Tomato Soup in Weekend Brunch (2 tbsp) = 8 tbsp (1/2 cup)
  await expect(butterRow).toContainText('½ cup');
  const globalIndeterminate = await butterRow
    .locator('input[type="checkbox"]')
    .evaluate((el) => (el as HTMLInputElement).indeterminate);
  expect(globalIndeterminate).toBe(true);

  // Click + Add -> enter multi-line ingredients -> 2 tbsp butter merges with existing butter (10 tbsp = 5/8 cup)!
  await page.getByRole('button', { name: 'Add' }).click();
  const addDialog = page.getByRole('dialog', { name: 'Add Ingredients' });
  const addInput = addDialog.getByLabel('Ingredients');
  await expect(addInput).toHaveValue('');
  await expect(addDialog.getByRole('button', { name: 'Add' })).toBeDisabled();
  await addInput.fill('2 tbsp unsalted butter\nPaper towels');
  await addDialog.getByRole('button', { name: 'Add' }).click();

  await expect(butterRow).toContainText('⅝ cup');
  await expect(butterRow).toContainText('Added');
  await expect(page.locator('.shop-row', { hasText: 'Paper towels' })).toBeVisible();

  // Reopening + Add starts empty and appends new items without overwriting prior added items
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(addInput).toHaveValue('');
  await addInput.fill('1 gallon milk');
  await addDialog.getByRole('button', { name: 'Add' }).click();
  await expect(page.locator('.shop-row', { hasText: 'milk' })).toBeVisible();
  await expect(page.locator('.shop-row', { hasText: 'Paper towels' })).toBeVisible();

  // Verify alphabetical sorting: baguette, crushed tomatoes, milk, Paper towels, rigatoni, unsalted butter
  const sortedNames = await page
    .locator('.shop-row .shop-name > span:first-child')
    .allTextContents();
  expect(sortedNames).toEqual([
    'baguette',
    'crushed tomatoes',
    'milk',
    'Paper towels',
    'rigatoni',
    'unsalted butter',
  ]);

  // Text filter narrows visible items and clears cleanly
  const searchInput = page.getByLabel('Filter groceries');
  await searchInput.fill('tomato');
  await expect(page.locator('.shop-row')).toHaveCount(1);
  await expect(page.locator('.shop-row', { hasText: 'crushed tomatoes' })).toBeVisible();
  await searchInput.fill('');
  await expect(page.locator('.shop-row')).toHaveCount(6);

  // 5. Meal filter + Recipe filter on /grocery (no duplicate chips, warm non-black active state, sticky across reload)
  const globalMealBtn = page.getByRole('button', { name: /Filter Meals/ });
  await globalMealBtn.click();
  await page.locator('.rf-panel:popover-open').getByLabel('Weekend Brunch').check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Remove Weekend Brunch filter' })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await expect(globalMealBtn).toHaveCSS('background-color', 'rgb(250, 244, 232)');
  await expect(globalMealBtn).toHaveCSS('color', 'rgb(36, 21, 11)');
  expect(
    await globalMealBtn.evaluate((el) => getComputedStyle(el, '::before').opacity),
  ).toBe('1');
  await expect(butterRow).toContainText('2 tbsp');
  await expect(page.locator('.shop-row', { hasText: 'rigatoni' })).toHaveCount(0);
  await expect(page.locator('.shop-row', { hasText: 'Paper towels' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Filter Meals (1 selected)' })).toBeVisible();
  await expect(butterRow).toContainText('2 tbsp');
  await page.getByRole('button', { name: 'Filter Meals (1 selected)' }).click();
  await page.locator('.rf-panel:popover-open').getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('Escape');

  // Filter by Added in Recipes filter
  await page.getByRole('button', { name: /Filter Recipes/ }).click();
  await page.locator('.rf-panel:popover-open').getByLabel('Added').check();
  await page.keyboard.press('Escape');
  await expect(butterRow).toContainText('2 tbsp');
  await expect(page.locator('.shop-row', { hasText: 'Paper towels' })).toBeVisible();
  await page.getByRole('button', { name: 'Filter Recipes (1 selected)' }).click();
  await page.locator('.rf-panel:popover-open').getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('Escape');

  // 6. Hide purchased hides fully checked items, stays sticky globally across views & reloads (zero shift)
  await butterRow.locator('input[type="checkbox"]').check();
  await expect(butterRow.locator('input[type="checkbox"]')).toBeChecked();
  const hideBtn = page.getByRole('button', { name: 'Hide purchased items' });
  const hideBoxBefore = await hideBtn.boundingBox();
  await hideBtn.click();
  await expect(hideBtn).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  await expect(hideBtn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const hideBoxAfter = await hideBtn.boundingBox();
  expect(Math.abs(hideBoxAfter!.width - hideBoxBefore!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(hideBoxAfter!.height - hideBoxBefore!.height)).toBeLessThanOrEqual(0.5);
  await expect(butterRow).toHaveCount(0);
  await expect(page.locator('.shop-row', { hasText: 'Paper towels' })).toBeVisible();

  // Global Reset purchased items button is enabled and clears checked items
  await expect(page.getByRole('button', { name: 'Reset purchased items' })).toBeEnabled();

  // Linked checkmarks & global sticky Hide purchased on Recipe Shop view!
  await page.goto(`/recipe/${R_PASTA}?mode=shop`);
  await expect(page.getByRole('button', { name: 'Hide purchased items' })).toHaveAttribute('aria-pressed', 'true');
  // Butter is checked so hidden by sticky hidePurchased; rigatoni remains visible
  await expect(page.locator('.shop-row', { hasText: 'unsalted butter' })).toHaveCount(0);
  await expect(page.locator('.shop-row', { hasText: 'rigatoni' })).toBeVisible();

  // Recipe Shop text filter persists across reload
  await page.getByLabel('Filter groceries').fill('riga');
  await page.reload();
  await expect(page.getByLabel('Filter groceries')).toHaveValue('riga');
  await expect(page.getByRole('button', { name: 'Hide purchased items' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Filter groceries').fill('');

  // Toggle Hide purchased off on Recipe Shop -> butter reappears checked; reset purchased prompts confirmation modal
  await page.getByRole('button', { name: 'Hide purchased items' }).click();
  await expect(page.getByRole('button', { name: 'Hide purchased items' })).toHaveAttribute('aria-pressed', 'false');
  await expect(
    page.locator('.shop-row', { hasText: 'unsalted butter' }).locator('input[type="checkbox"]'),
  ).toBeChecked();
  await page.getByRole('button', { name: 'Reset purchased items' }).click();
  const resetDialog = page.getByRole('dialog', { name: 'Reset purchased items' });
  await expect(resetDialog).toBeVisible();
  await expect(resetDialog).toContainText('Uncheck all purchased items');
  await resetDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(resetDialog).toBeHidden();
  await expect(
    page.locator('.shop-row', { hasText: 'unsalted butter' }).locator('input[type="checkbox"]'),
  ).toBeChecked();

  await page.getByRole('button', { name: 'Reset purchased items' }).click();
  await resetDialog.getByRole('button', { name: 'Reset' }).click();
  await expect(
    page.locator('.shop-row', { hasText: 'unsalted butter' }).locator('input[type="checkbox"]'),
  ).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Reset purchased items' })).toBeDisabled();

  // 7. Clear list confirmation modal (Cancel keeps list; Clear List clears meals, standalone recipes, and added ingredients)
  await page.goto('/grocery');
  await expect(page.getByRole('button', { name: 'Hide purchased items' })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Clear grocery list' }).click();
  const clearDialog = page.getByRole('dialog', { name: 'Clear grocery list' });
  await expect(clearDialog).toBeVisible();
  await expect(clearDialog).toContainText('Remove all meals, recipes, and added items');
  await clearDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(clearDialog).toBeHidden();
  await expect(page.locator('.shop-row', { hasText: 'unsalted butter' })).toBeVisible();

  await page.getByRole('button', { name: 'Clear grocery list' }).click();
  await clearDialog.getByRole('button', { name: 'Clear List' }).click();
  await expect(page.getByText('No groceries yet.')).toBeVisible();

  await page.reload();
  await expect(page.getByText('No groceries yet.')).toBeVisible();

  expect(errors).toEqual([]);
});

test('AppNav 3-link bar, Meal header, and Global Groceries toolbar maintain zero overflow, steady desktop sizing across 720px, and >= 44px touch targets on coarse pointers', async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await seedCookbook(page);
  await page.goto(`/recipe/${R_PASTA}`);
  await page.getByRole('button', { name: 'Add to grocery list' }).click();
  await page.goto(`/meal/${MEAL_DINNER}?mode=shop`);
  await page.getByRole('button', { name: 'Include in groceries' }).click();
  await page.goto('/grocery');
  await expect(page.getByRole('heading', { name: 'Groceries' })).toBeVisible();

  for (const width of [375, 390, 540, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const metrics = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const header = document.querySelector('.spine-rail')!;
      const isCompact = header.classList.contains('is-compact');
      const navLinks = [...document.querySelectorAll('.spine-core .nav-item')]
        .filter((el) => getComputedStyle(el).display !== 'none')
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, height: r.height };
        });
      const trigger = document.querySelector('.menu-trigger')?.getBoundingClientRect();
      const stripe = document.querySelector('.spine-tri-stripe')?.getBoundingClientRect();
      return {
        overflow,
        isCompact,
        navLinks,
        triggerHeight: trigger?.height ?? 0,
        stripeLeft: stripe?.left ?? null,
      };
    });

    expect(metrics.overflow).toBeLessThanOrEqual(1);
    if (metrics.isCompact) {
      expect(metrics.triggerHeight).toBeGreaterThanOrEqual(44);
    } else {
      for (const link of metrics.navLinks) {
        expect(link.right).toBeLessThanOrEqual(width + 1);
        if (width <= 820) {
          expect(link.height).toBeGreaterThanOrEqual(44);
        } else if (metrics.stripeLeft !== null) {
          expect(link.right).toBeLessThanOrEqual(metrics.stripeLeft + 1);
        }
      }
    }
  }

  // Desktop fine pointer: resizing across 720px -> 719px does NOT inflate grocery controls
  await page.setViewportSize({ width: 720, height: 844 });
  const heightsAt720 = await Promise.all([
    page.getByRole('button', { name: 'Add' }).boundingBox(),
    page.locator('.search').boundingBox(),
    page.getByRole('button', { name: /Filter Meals/ }).boundingBox(),
    page.getByRole('button', { name: /Filter Recipes/ }).boundingBox(),
    page.getByRole('button', { name: 'Hide purchased items' }).boundingBox(),
  ]);
  await page.setViewportSize({ width: 719, height: 844 });
  const heightsAt719 = await Promise.all([
    page.getByRole('button', { name: 'Add' }).boundingBox(),
    page.locator('.search').boundingBox(),
    page.getByRole('button', { name: /Filter Meals/ }).boundingBox(),
    page.getByRole('button', { name: /Filter Recipes/ }).boundingBox(),
    page.getByRole('button', { name: 'Hide purchased items' }).boundingBox(),
  ]);
  for (let i = 0; i < heightsAt720.length; i += 1) {
    expect(Math.abs(heightsAt719[i]!.height - heightsAt720[i]!.height)).toBeLessThanOrEqual(0.5);
  }

  // Coarse touch device (pointer: coarse): touch targets >= 44px
  const touchCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const touchPage = await touchCtx.newPage();
  await seedCookbook(touchPage);
  await touchPage.goto(`/recipe/${R_PASTA}`);
  await touchPage.getByRole('button', { name: 'Add to grocery list' }).click();
  await touchPage.goto(`/meal/${MEAL_DINNER}?mode=shop`);
  await touchPage.getByRole('button', { name: 'Include in groceries' }).click();
  await touchPage.goto('/grocery');
  await expect(touchPage.getByRole('heading', { name: 'Groceries' })).toBeVisible();
  for (const loc of [
    touchPage.getByRole('button', { name: 'Add' }),
    touchPage.locator('.search'),
    touchPage.getByRole('button', { name: /Filter Meals/ }),
    touchPage.getByRole('button', { name: /Filter Recipes/ }),
    touchPage.getByRole('button', { name: 'Hide purchased items' }),
    touchPage.getByRole('button', { name: 'Reset purchased items' }),
    touchPage.getByRole('button', { name: 'Clear grocery list' }),
  ]) {
    const box = await loc.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await touchCtx.close();

  await page.setViewportSize({ width: 390, height: 844 });

  // Progressive breaking: Recipe Shop stays on 1 row at 390px while Meal & Global break filter + actions together onto row 2
  await page.goto(`/recipe/${R_PASTA}?mode=shop`);
  const recipeSearchBox = await page.locator('.list-bar .search').boundingBox();
  const recipeActionsBox = await page.locator('.list-bar .list-actions').boundingBox();
  expect(Math.abs(recipeSearchBox!.y - recipeActionsBox!.y)).toBeLessThanOrEqual(4);

  // Add a very long recipe name to Sunday Dinner to verify Recipes popover never scrolls horizontally on mobile
  await page.evaluate(
    async ({ mealId }) => {
      const longId = '44444444-4444-4444-8444-444444444444';
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('mize-recipes');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(['recipes', 'meals'], 'readwrite');
      tx.objectStore('recipes').put({
        id: longId,
        updatedAt: Date.now(),
        name: 'Extraordinarily Long Slow-Braised Caramelized Shallot and Wild Mushroom Risotto',
        source: 'Test',
        yield: { min: 4, unit: 'servings' },
        difficulty: 'hard',
        equipment: [],
        rating: 5,
        favorite: false,
        groups: [
          {
            id: 'g-long',
            ingredients: [
              {
                id: 'i-long',
                raw: '1 cup arborio rice',
                amount: { min: 1 },
                unit: 'cup',
                name: 'arborio rice',
                canonicalKey: 'arborio rice',
                scalable: true,
              },
            ],
            procedure: 'Stir.',
            times: {},
          },
        ],
      });
      const meal = await new Promise<any>((resolve, reject) => {
        const req = tx.objectStore('meals').get(mealId);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      meal.items.push({ recipeId: longId, scale: 1, addedAt: Date.now(), checkedShopKeys: [] });
      tx.objectStore('meals').put(meal);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { mealId: MEAL_DINNER },
  );

  for (const width of [375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/meal/${MEAL_DINNER}?mode=shop`);
    const mealSearchBox = await page.locator('.list-bar .search').boundingBox();
    const mealFilterBox = await page.locator('.list-bar .filter-group').boundingBox();
    const mealActionsBox = await page.locator('.list-bar .list-actions').boundingBox();
    // Filter selector and action icons always stay paired on the same row (actions are never isolated alone)
    expect(Math.abs(mealFilterBox!.y - mealActionsBox!.y)).toBeLessThanOrEqual(4);
    if (width <= 375) {
      expect(mealFilterBox!.y).toBeGreaterThan(mealSearchBox!.y + mealSearchBox!.height - 4);
    }
    const mealOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(mealOverflow).toBeLessThanOrEqual(1);

    // Open Recipes popover on mobile: ZERO horizontal scroll and stays inside viewport
    await page.getByRole('button', { name: /Filter Recipes/ }).click();
    const popMetrics = await page.evaluate(() => {
      const panel = document.querySelector('.rf-panel:popover-open') as HTMLElement;
      const list = panel.querySelector('.rf-list') as HTMLElement;
      const rect = panel.getBoundingClientRect();
      return {
        panelScrollX: panel.scrollWidth - panel.clientWidth,
        listScrollX: list.scrollWidth - list.clientWidth,
        left: rect.left,
        right: rect.right,
      };
    });
    expect(popMetrics.panelScrollX).toBeLessThanOrEqual(1);
    expect(popMetrics.listScrollX).toBeLessThanOrEqual(1);
    expect(popMetrics.left).toBeGreaterThanOrEqual(-1);
    expect(popMetrics.right).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press('Escape');

    // Global Grocery List at mobile width: Meals + Recipes + actions share row 2 and neither popover scrolls horizontally
    await page.goto('/grocery');
    const globalSearchBox = await page.locator('.list-bar .search').boundingBox();
    const globalFilterBox = await page.locator('.list-bar .filter-group').boundingBox();
    const globalActionsBox = await page.locator('.list-bar .list-actions').boundingBox();
    expect(globalFilterBox!.y).toBeGreaterThan(globalSearchBox!.y + globalSearchBox!.height - 4);
    expect(Math.abs(globalFilterBox!.y - globalActionsBox!.y)).toBeLessThanOrEqual(4);

    for (const label of [/Filter Meals/, /Filter Recipes/]) {
      await page.getByRole('button', { name: label }).click();
      const gPop = await page.evaluate(() => {
        const panel = document.querySelector('.rf-panel:popover-open') as HTMLElement;
        const list = panel.querySelector('.rf-list') as HTMLElement;
        const rect = panel.getBoundingClientRect();
        return {
          panelScrollX: panel.scrollWidth - panel.clientWidth,
          listScrollX: list.scrollWidth - list.clientWidth,
          left: rect.left,
          right: rect.right,
        };
      });
      expect(gPop.panelScrollX).toBeLessThanOrEqual(1);
      expect(gPop.listScrollX).toBeLessThanOrEqual(1);
      expect(gPop.left).toBeGreaterThanOrEqual(-1);
      expect(gPop.right).toBeLessThanOrEqual(width + 1);
      await page.keyboard.press('Escape');
    }
  }

  expect(errors).toEqual([]);
});
