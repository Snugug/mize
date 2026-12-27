import { expect, test } from '@playwright/test';

test.describe('Recipe variants & optional steps', () => {
  test('full flow: edit variants & optional steps with 0px shift, library chips/search, cook/shop toggles, meals, prep plan, grocery, and variant deletion', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/recipe/new');

    // 1. Create base recipe "Vanilla Ice Cream" with 2 base steps + 1 optional base step
    await page.getByLabel('Recipe Name', { exact: true }).fill('Vanilla Ice Cream');
    await page.getByLabel('Source', { exact: true }).fill('Hello, My Name Is Ice Cream');
    await page.getByLabel('Yield', { exact: true }).fill('1 quart');
    await page.getByLabel('Equipment', { exact: true }).fill('Saucepan, Ice cream maker');

    await page.getByLabel('Step 1 title').fill('Steep & Heat Dairy');
    await page
      .getByLabel('Ingredients')
      .first()
      .fill('2 cups heavy cream\n1 cup whole milk\n1 vanilla bean');
    await page
      .getByLabel('Procedure')
      .first()
      .fill('Combine dairy and vanilla bean; steep 20 minutes.');

    await page.getByRole('button', { name: 'Add Step' }).last().click();
    await page.getByLabel('Step 2 title').fill('Churn');
    await page
      .getByLabel('Procedure')
      .nth(1)
      .fill('Chill 8 hours, then churn 25 minutes.');

    await page.getByRole('button', { name: 'Add Step' }).last().click();
    await page.getByLabel('Step 3 title').fill('Sprinkle Topping');
    await page
      .getByLabel('Ingredients')
      .nth(2)
      .fill('2 tbsp rainbow sprinkles');
    await page
      .getByLabel('Procedure')
      .nth(2)
      .fill('Scatter sprinkles over scoops.');
    await page
      .locator('section[aria-label="Step 3"] label', { hasText: 'Optional' })
      .click();

    // 2. Verify 0px layout shift when opening + Variant dialog from 0 variants (document-relative Y)
    await page.locator('.variant-editor-bar').scrollIntoViewIfNeeded();
    const docMetrics = () =>
      page.evaluate(() => {
        const bar = document.querySelector('.variant-editor-bar')!;
        const stack = document.querySelector('.groups-stack')!;
        return {
          barH: bar.getBoundingClientRect().height,
          stackDocY: stack.getBoundingClientRect().top + window.scrollY,
        };
      });
    const beforeOpen = await docMetrics();

    await page.getByRole('button', { name: 'Add variant', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Add Variant' })).toBeVisible();

    const duringOpen = await docMetrics();
    expect(Math.abs(duringOpen.barH - beforeOpen.barH)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(duringOpen.stackDocY - beforeOpen.stackDocY)).toBeLessThanOrEqual(0.5);

    // Add "Coffee" variant
    await page.getByLabel('Variant Name', { exact: true }).fill('Coffee');
    await page.locator('dialog[open]').getByRole('button', { name: 'Add Variant', exact: true }).click();

    // Verify active pill uses burnt-orange accent (not black/espresso fill)
    const coffeePillBg = await page
      .locator('.variant-editor-bar .vpick-btn[aria-pressed="true"]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(coffeePillBg).toBe('rgb(166, 56, 6)');

    // Inherited base steps are all open with visible ingredients & procedures, disabled until Customize is clicked
    await expect(page.getByLabel('Ingredients')).toHaveCount(3);
    await expect(page.getByLabel('Procedure')).toHaveCount(3);
    await expect(page.getByLabel('Ingredients').first()).toHaveValue(
      '2 cups heavy cream\n1 cup whole milk\n1 vanilla bean',
    );
    await expect(page.getByLabel('Ingredients').first()).toBeDisabled();
    await expect(page.getByLabel('Procedure').first()).toBeDisabled();
    await expect(page.getByLabel('Step 1 title')).toBeDisabled();
    await expect(page.getByLabel('Ingredients').nth(1)).toBeDisabled();
    await expect(page.getByLabel('Procedure').nth(1)).toHaveValue(
      'Chill 8 hours, then churn 25 minutes.',
    );
    await expect(page.getByLabel('Procedure').nth(1)).toBeDisabled();
    await expect(page.getByLabel('Ingredients').nth(2)).toHaveValue(
      '2 tbsp rainbow sprinkles',
    );
    await expect(page.getByLabel('Ingredients').nth(2)).toBeDisabled();

    // Measure Step 1 & Step 2 geometry before unlocking Step 1 (must have 0px shift)
    const stepMetrics = () =>
      page.evaluate(() => {
        const s1 = document.querySelector('section[aria-label="Step 1"]')!;
        const s1Title = s1.querySelector('input[type="text"]')!;
        const s2 = document.querySelector('section[aria-label="Step 2"]')!;
        return {
          s1H: s1.getBoundingClientRect().height,
          s1TitleW: s1Title.getBoundingClientRect().width,
          s2DocY: s2.getBoundingClientRect().top + window.scrollY,
        };
      });
    const beforeUnlock = await stepMetrics();

    // Unlock Step 1 via tri-state lock button -> 0px shift, lock-open-right allows re-lock, Skip stays independent
    const unlockStep1Btn = page.getByRole('button', { name: 'Unlock Steep & Heat Dairy' });
    await expect(unlockStep1Btn).toHaveAccessibleDescription('Step is locked to base recipe');
    await unlockStep1Btn.click();
    await expect(page.getByLabel('Ingredients').first()).toBeEnabled();
    await expect(page.getByLabel('Procedure').first()).toBeEnabled();
    await expect(page.getByLabel('Step 1 title')).toBeEnabled();
    await expect(page.getByLabel('Ingredients').nth(1)).toBeDisabled();
    await expect(page.getByLabel('Procedure').nth(1)).toBeDisabled();

    const afterUnlock = await stepMetrics();
    expect(Math.abs(afterUnlock.s1H - beforeUnlock.s1H)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(afterUnlock.s1TitleW - beforeUnlock.s1TitleW)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(afterUnlock.s2DocY - beforeUnlock.s2DocY)).toBeLessThanOrEqual(0.5);

    // Tri-state button transitions to Lock (lock-open-right) when unchanged or whitespace/newline-equivalent
    const lockStep1Btn = page.getByRole('button', { name: 'Lock Steep & Heat Dairy' });
    await expect(lockStep1Btn).toBeVisible();
    await expect(lockStep1Btn).toHaveAccessibleDescription(
      'Step is unlocked and matches base recipe',
    );
    await expect(page.getByRole('button', { name: 'Skip Steep & Heat Dairy' })).toBeVisible();

    // Add trailing spaces + blank newlines -> still equivalent to base -> re-lock works
    await page
      .getByLabel('Procedure')
      .first()
      .fill('Combine dairy and vanilla bean; steep 20 minutes.   \n\n');
    await expect(lockStep1Btn).toBeEnabled();
    await lockStep1Btn.click();
    await expect(page.getByLabel('Ingredients').first()).toBeDisabled();
    await expect(page.getByLabel('Procedure').first()).toBeDisabled();
    await expect(page.getByLabel('Procedure').first()).toHaveValue(
      'Combine dairy and vanilla bean; steep 20 minutes.',
    );

    // Unlock Step 1 again and make a real change -> tri-state becomes Reset while Skip stays visible
    await page.getByRole('button', { name: 'Unlock Steep & Heat Dairy' }).click();
    await page
      .getByLabel('Ingredients')
      .first()
      .fill('2 cups heavy cream\n1 cup whole milk\n1/2 cup whole coffee beans');
    await page
      .getByLabel('Procedure')
      .first()
      .fill('Combine dairy and coffee beans; steep 30 minutes.');
    const resetStep1Btn = page.getByRole('button', {
      name: 'Reset Steep & Heat Dairy to base',
    });
    await expect(resetStep1Btn).toBeEnabled();
    await expect(resetStep1Btn).toHaveAccessibleDescription(
      'Step is customized from base recipe',
    );
    await expect(page.getByRole('button', { name: 'Skip Steep & Heat Dairy' })).toBeVisible();

    // Insert optional middle step "Chocolate Chip Filling" after Step 1
    await page.getByRole('button', { name: 'Add Step' }).nth(1).click();
    const insertedCard = page.locator('section.accent-inserted');
    await insertedCard.locator('input[type="text"]').first().fill('Chocolate Chip Filling');
    await insertedCard
      .getByLabel('Ingredients')
      .fill('4 oz semisweet chocolate\n1 tbsp coconut oil');
    await insertedCard
      .getByLabel('Procedure')
      .fill('Melt chocolate with oil for 8 minutes and drizzle during churn.');
    await insertedCard.locator('label', { hasText: 'Optional' }).click();

    // Force-skip optional base Step 3 ("Sprinkle Topping") on Coffee
    await page.getByRole('button', { name: 'Skip Sprinkle Topping' }).click();

    // Edit Coffee details: verify spaces & commas work and Enter does NOT submit outer form
    await page.getByRole('button', { name: 'Edit Coffee details' }).click();
    const equipInput = page.locator('#edit-variant-equip');
    await equipInput.fill('Spice grinder, Fine mesh sieve');
    await expect(equipInput).toHaveValue('Spice grinder, Fine mesh sieve');
    await equipInput.press('Enter');
    // Still inside the editor (did not submit outer form)
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();

    // Add "Strawberry" variant with extra Blender equipment
    await page.getByRole('button', { name: 'Add variant', exact: true }).click();
    await page.locator('dialog[open]').getByLabel('Variant Name', { exact: true }).fill('Strawberry');
    await page.locator('dialog[open]').getByLabel('Extra Equipment', { exact: true }).fill('Blender');
    await page.locator('dialog[open]').getByRole('button', { name: 'Add Variant', exact: true }).click();

    // Verify 0px layout shift switching between variant pills
    const yBeforeSwitch = (await page.locator('.variant-steps').boundingBox())!.y;
    await page.locator('.variant-editor-bar').getByRole('button', { name: 'Coffee' }).click();
    const yAfterSwitch = (await page.locator('.variant-steps').boundingBox())!.y;
    expect(Math.abs(yAfterSwitch - yBeforeSwitch)).toBeLessThanOrEqual(0.5);

    // Save recipe (lands on Coffee variant detail view)
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/recipe\/.+\?v=/);

    // 3. Verify Recipe Hero & Cook View (locked UI: no forbidden badges, Harvest Gold active pill without underline)
    const heroStrip = page.locator('.hero .variant-strip');
    await expect(heroStrip.getByRole('button', { name: 'Vanilla Ice Cream' })).toBeVisible();
    await expect(heroStrip.getByRole('button', { name: 'Coffee' })).toHaveAttribute('aria-pressed', 'true');
    await expect(heroStrip.getByRole('button', { name: 'Strawberry' })).toBeVisible();
    await expect(page.locator('.cook-table')).not.toContainText('Variant Step');
    await expect(page.locator('.cook-table')).not.toContainText('Added Step');
    await expect(page.locator('.cook-table')).not.toContainText('Sprinkle Topping');
    await expect(page.locator('.cook-table')).toContainText('whole coffee beans');
    await expect(page.locator('.cook-table')).toContainText('Chocolate Chip Filling');

    // Toggle optional Chocolate Chip Filling checkbox OFF -> body collapses, Shop drops chocolate
    const chocCheckbox = page.getByRole('checkbox', {
      name: 'Include optional step Chocolate Chip Filling',
    });
    await expect(chocCheckbox).toBeChecked();
    await chocCheckbox.uncheck();
    await expect(page.locator('.cook-table')).not.toContainText('semisweet chocolate');

    await page.getByRole('tab', { name: 'Shop' }).click();
    await expect(page).toHaveURL(/mode=shop.*v=|v=.*mode=shop/);
    await expect(page.locator('.shop-list')).toContainText('coffee beans');
    await expect(page.locator('.shop-list')).not.toContainText('semisweet chocolate');

    // Re-include Chocolate Chip Filling in Cook mode -> Shop shows chocolate again
    await page.getByRole('tab', { name: 'Cook' }).click();
    await page
      .getByRole('checkbox', { name: 'Include optional step Chocolate Chip Filling' })
      .check();
    await expect(page.locator('.cook-table')).toContainText('semisweet chocolate');

    // 4. Add Coffee to Global Grocery, then switch to Vanilla Ice Cream and add base to Global Grocery too
    await page.getByRole('button', { name: 'Add to grocery list' }).click();
    await heroStrip.getByRole('button', { name: 'Vanilla Ice Cream' }).click();
    await expect(page.locator('.cook-table')).toContainText('vanilla bean');
    await expect(page.locator('.cook-table')).toContainText('Sprinkle Topping');
    await page.getByRole('button', { name: 'Add to grocery list' }).click();

    // Check Global Grocery has both vanilla bean and coffee beans and checking coffee beans works
    await page.getByRole('link', { name: 'Groceries' }).click();
    await expect(page.locator('.shop-list')).toContainText('vanilla bean');
    await expect(page.locator('.shop-list')).toContainText('coffee beans');
    await expect(page.locator('.shop-list')).toContainText('semisweet chocolate');
    const coffeeShopRow = page.locator('.shop-list li', { hasText: 'coffee beans' });
    await coffeeShopRow.locator('input[type="checkbox"]').check();
    await expect(coffeeShopRow.locator('input[type="checkbox"]')).toBeChecked();

    // 5. Library view: full-width chips, no "N variants" text, search matches variant ingredients
    await page.getByRole('link', { name: 'Recipes' }).first().click();
    const card = page.locator('article.card', { hasText: 'Vanilla Ice Cream' });
    await expect(card).not.toContainText('2 variants');
    await expect(card.getByRole('link', { name: 'Coffee' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Strawberry' })).toBeVisible();

    await page.getByPlaceholder('Search').fill('coffee beans');
    await expect(card).toBeVisible();
    await page.getByPlaceholder('Search').fill('');

    // Clicking Strawberry chip opens directly on Strawberry with Blender equipment
    await card.getByRole('link', { name: 'Strawberry' }).click();
    await expect(page.locator('.hero')).toContainText('Blender');

    // 6. Meals & Prep Plan with BOTH Vanilla Ice Cream and Coffee simultaneously
    await page.getByRole('link', { name: 'Meals' }).click();
    await page.getByRole('button', { name: 'New Meal' }).first().click();
    await page.locator('#new-meal-name').fill('Ice Cream Social');
    await page.locator('dialog[open]').getByRole('button', { name: 'Create' }).click();
    await page.getByRole('button', { name: 'Add Recipes' }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByRole('checkbox', { name: 'Vanilla Ice Cream', exact: true }).check();
    await dialog.getByRole('checkbox', { name: 'Vanilla Ice Cream — Coffee', exact: true }).check();
    await dialog.getByRole('button', { name: 'Close' }).click();

    const mealRail = page.getByRole('navigation', { name: 'Ice Cream Social recipes' });
    await expect(mealRail).toContainText('Vanilla Ice Cream');
    await expect(mealRail).toContainText('Vanilla Ice Cream · Coffee');

    await page.getByRole('button', { name: 'Prep Plan' }).click();
    await expect(page.locator('.meal-stage')).toContainText('Chocolate Chip Filling');
    await expect(page.locator('.meal-stage')).toContainText('Sprinkle Topping');

    // 7. Delete Strawberry variant via modal confirmation and confirm clean save
    await page.getByRole('link', { name: 'Recipes' }).first().click();
    await page.locator('article.card').getByRole('link', { name: 'Strawberry' }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('button', { name: 'Edit Strawberry details' }).click();
    const detailsDialog = page.getByRole('dialog', { name: 'Strawberry' });
    await detailsDialog.getByRole('button', { name: 'Delete' }).click();
    const deleteVariantDialog = page.getByRole('dialog', { name: 'Delete variant' });
    await expect(deleteVariantDialog).toBeVisible();
    await deleteVariantDialog.getByRole('button', { name: 'Delete Variant' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.hero .variant-strip')).not.toContainText('Strawberry');

    expect(errors).toEqual([]);
  });
});
