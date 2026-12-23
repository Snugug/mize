import { expect, test, type Locator } from '@playwright/test';

const TAN_COLORS = new Set([
  'rgb(239, 224, 198)', // --bg #efe0c6
  'rgb(229, 210, 178)', // --surface-subtle #e5d2b2
  'rgb(220, 197, 160)', // --surface-hover #dcc5a0
  'rgb(246, 226, 184)', // old gold-surface mix #f6e2b8
]);

async function assertHoverNoTanNoShift(locator: Locator): Promise<void> {
  const before = await locator.boundingBox();
  expect(before).not.toBeNull();
  await locator.hover();
  const after = await locator.boundingBox();
  expect(after).not.toBeNull();
  expect(Math.abs(after!.x - before!.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after!.width - before!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after!.height - before!.height)).toBeLessThanOrEqual(0.5);

  const bg = await locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(TAN_COLORS.has(bg)).toBe(false);
}

const SAMPLE_RECIPE_1 = `# Brown Butter, Sage, and Wild Mushroom Dressing
Yield: 6 portions

| Ingredient | Amount | Procedure |
| --- | --- | --- |
| Mushroom stock | 4 cups | Simmer stock and dried mushrooms for 15 minutes. |
| Dried shiitake mushrooms | 5 | |
| Unsalted butter | 2 tbsp | Sauté onion until translucent (about 4 minutes). |
| Large yellow onion, finely chopped | 1 | |
| Fresh sage leaves, finely minced | 3 tbsp | Fold herbs into warm dressing and bake for 45 minutes. |
`;

const SAMPLE_RECIPE_2 = `# Roasted Garlic Mashed Potatoes
Yield: 4 portions

| Ingredient | Amount | Procedure |
| --- | --- | --- |
| Yukon Gold potatoes, peeled and cubed | 2 lb | Boil potatoes in salted water for 15 minutes. |
| Unsalted butter | 4 tbsp | Mash potatoes with butter and warm cream until smooth. |
`;

test('verifies hover states, meals list, per-meal scaling, grocery list layout, and inset stacked divider', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/');

  // Seed two recipes through the real Quick Paste UI
  for (const md of [SAMPLE_RECIPE_1, SAMPLE_RECIPE_2]) {
    await page.getByRole('button', { name: 'New Recipe' }).first().click();
    await page.getByRole('button', { name: /Quick Paste/i }).click();
    await page.locator('dialog[open] textarea').fill(md);
    await page.locator('dialog[open]').getByRole('button', { name: /Import|Parse|Apply/i }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('tab', { name: 'Cook' })).toBeVisible();
    await page.getByRole('link', { name: 'Recipes', exact: true }).click();
  }

  // 1. Recipe card buttons: no tan hover, zero layout shift
  const firstCard = page.locator('article.card').first();
  await expect(firstCard).toBeVisible();
  await assertHoverNoTanNoShift(firstCard.getByRole('button', { name: 'Meal' }));
  await assertHoverNoTanNoShift(firstCard.getByRole('button', { name: /^Favorite / }));
  await assertHoverNoTanNoShift(firstCard.getByRole('link', { name: /^Shop / }));

  // Create two meals and add both recipes to Meal 1 and recipe 1 to Meal 2
  await page.getByRole('link', { name: 'Meals', exact: true }).click();
  await page.getByLabel('New meal name').fill('Thanksgiving Dinner');
  await page.getByRole('button', { name: 'New Meal' }).click();
  await expect(page.locator('#meal-name-input')).toHaveValue('Thanksgiving Dinner');

  await page.getByRole('button', { name: 'Add Recipes', exact: true }).click();
  const picker = page.locator('dialog[open]');
  await assertHoverNoTanNoShift(picker.locator('label.row').first());
  await picker.getByLabel('Brown Butter, Sage, and Wild Mushroom Dressing').check();
  await picker.getByLabel('Roasted Garlic Mashed Potatoes').check();
  await picker.getByRole('button', { name: 'Close' }).click();

  // Create Meal 2 containing the same recipe
  await page.getByRole('link', { name: 'Meals', exact: true }).click();
  await page.getByLabel('New meal name').fill('Sunday Supper');
  await page.getByRole('button', { name: 'New Meal' }).click();
  await expect(page.locator('#meal-name-input')).toHaveValue('Sunday Supper');
  await page.getByRole('button', { name: 'Add Recipes', exact: true }).click();
  await page.locator('dialog[open]').getByLabel('Brown Butter, Sage, and Wild Mushroom Dressing').check();
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();

  // 2. Meals page: no recipe count and no list of recipe names, no tan hover
  await page.getByRole('link', { name: 'Meals', exact: true }).click();
  const dinnerCard = page.locator('article.meal-card', { hasText: 'Thanksgiving Dinner' });
  await expect(dinnerCard).toBeVisible();
  await expect(dinnerCard).not.toContainText(/recipe/i);
  await expect(dinnerCard).not.toContainText('Brown Butter');
  await expect(dinnerCard).not.toContainText('Roasted Garlic');
  await assertHoverNoTanNoShift(dinnerCard);

  // 3. Meal detail: no "Dish Scale", non-tan sidebar hover, per-meal scaling isolated from Meal 2 and standalone recipe
  await dinnerCard.getByRole('link', { name: 'Thanksgiving Dinner', exact: true }).click();
  await expect(page.locator('#meal-name-input')).toHaveValue('Thanksgiving Dinner');
  await expect(page.locator('body')).not.toContainText('Dish Scale');
  await expect(page.locator('.toolbar.embedded')).toHaveCSS('border-bottom-width', '0px');
  const headBox = await page.locator('.toolbar.embedded .embedded-heading').boundingBox();
  const ctrlBox = await page.locator('.toolbar.embedded .toolbar-controls').boundingBox();
  expect(
    Math.abs(headBox!.y + headBox!.height - (ctrlBox!.y + ctrlBox!.height)),
  ).toBeLessThanOrEqual(1);

  await assertHoverNoTanNoShift(page.locator('.grocery-btn'));
  await assertHoverNoTanNoShift(page.locator('.add-btn'));
  await assertHoverNoTanNoShift(page.locator('.rail-row').first());

  // Scale Brown Butter Dressing to 2x inside Thanksgiving Dinner
  const scaleInput = page.getByLabel('Scale multiplier');
  await expect(scaleInput).toHaveValue('1');
  await scaleInput.fill('2');
  await scaleInput.dispatchEvent('change');
  await expect(page.locator('.cook-table')).toContainText('8 cups');

  // Check Grocery List in Thanksgiving Dinner (desktop)
  await page.locator('.grocery-btn').click();
  await expect(page.locator('.shop-list')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/purchased/i);
  await assertHoverNoTanNoShift(page.locator('.shop-label').first());
  // Confirm scaled butter (2*2 tbsp + 4 tbsp = 8 tbsp = 1/2 cup) and compact amount column width
  await expect(page.locator('.shop-list')).toContainText('½ cup');
  const desktopAmountBox = await page.locator('.shop-amount').first().boundingBox();
  expect(desktopAmountBox!.width).toBeLessThanOrEqual(96);

  // Verify Sunday Supper (Meal 2) still has Brown Butter Dressing at 1x
  await page.getByRole('link', { name: 'Meals', exact: true }).click();
  await page.getByRole('link', { name: 'Sunday Supper', exact: true }).click();
  await expect(page.getByLabel('Scale multiplier')).toHaveValue('1');
  await expect(page.locator('.cook-table')).toContainText('4 cups');

  // Verify standalone recipe page STILL has scale 1x (not global!)
  await page.locator('.embedded-title a').click();
  await expect(page.getByRole('tab', { name: 'Cook' })).toBeVisible();
  await expect(page.getByLabel('Scale multiplier')).toHaveValue('1');
  await expect(page.locator('.cook-table')).toContainText('4 cups');

  // Verify Recipe Shop view has no "purchased" text
  await page.getByRole('tab', { name: 'Shop' }).click();
  await expect(page.locator('.shop-list')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/purchased/i);

  // Verify Thanksgiving Dinner still retains 2x on return
  await page.getByRole('link', { name: 'Meals', exact: true }).click();
  await page.getByRole('link', { name: 'Thanksgiving Dinner', exact: true }).click();
  await expect(page.getByLabel('Scale multiplier')).toHaveValue('2');
  await expect(page.locator('.cook-table')).toContainText('8 cups');

  // 4. Mobile viewport (375x812): Grocery list layout + stacked Ingredients/Procedure inset 1px dashed divider
  await page.setViewportSize({ width: 375, height: 812 });

  // Stacked CookTable: check every step's .cell-ing::after has 1px dashed inset border
  const dividerMetrics = await page.locator('.cell-ing').evaluateAll((cells) =>
    cells.map((cell) => {
      const style = getComputedStyle(cell, '::after');
      const rect = cell.getBoundingClientRect();
      return {
        borderBottomStyle: style.borderBottomStyle,
        borderBottomWidth: style.borderBottomWidth,
        left: parseFloat(style.left),
        right: parseFloat(style.right),
        width: parseFloat(style.width),
        cellWidth: rect.width,
      };
    }),
  );
  expect(dividerMetrics.length).toBeGreaterThanOrEqual(2);
  for (const m of dividerMetrics) {
    expect(m.borderBottomStyle).toBe('dashed');
    expect(m.borderBottomWidth).toBe('1px');
    expect(m.left).toBeGreaterThanOrEqual(12);
    expect(m.right).toBeGreaterThanOrEqual(12);
    expect(m.width).toBeLessThan(m.cellWidth - 20);
  }

  // Mobile Grocery List: count/size inline, ingredient name gets generous space, no horizontal overflow
  await page.locator('.rail-summary').click();
  await page.locator('.grocery-btn').click();
  await expect(page.locator('.shop-list')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/purchased/i);

  const mobileShopMetrics = await page.evaluate(() => {
    const label = document.querySelector('.shop-label')!;
    const body = document.querySelector('.shop-item-body')!;
    const amount = document.querySelector('.shop-amount')!;
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      labelWidth: label.getBoundingClientRect().width,
      bodyWidth: body.getBoundingClientRect().width,
      amountDisplay: getComputedStyle(amount).display,
    };
  });
  expect(mobileShopMetrics.overflow).toBe(false);
  expect(mobileShopMetrics.amountDisplay).toBe('inline');
  expect(mobileShopMetrics.bodyWidth / mobileShopMetrics.labelWidth).toBeGreaterThan(0.75);

  expect(errors).toEqual([]);
});
