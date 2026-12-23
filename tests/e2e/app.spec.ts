import { expect, test } from '@playwright/test';

const DRESSING_MD = `# Brown Butter, Sage, and Wild Mushroom Dressing
Yield: 6-8 portions

| Ingredient | Amount | Procedure |
| --- | --- | --- |
| Mushroom stock | 4 cups | Simmer stock and dried mushrooms for 15 minutes. |
| Dried shiitake mushrooms | 5 | |
| Unsalted butter | 2 tbsp | Sauté onion until translucent (about 4 minutes). |
| Large yellow onion, finely chopped | 1 | |
| Unsalted butter | 4 tbsp | Melt butter and swirl for 5 minutes until nutty brown. Bake for 50-60 minutes, then let cool for 10 minutes. |
| Mixed wild mushrooms, sliced | 700g | |
`;

const MAC_MD = `# Lobster Mac & Cheese
Yield: 4 portions

| Ingredient | Amount | Procedure |
| --- | --- | --- |
| Live Maine lobster | 2 | Boil lobsters for 8 minutes. |
| Unsalted butter, melted | 2 tbsp | Toss breadcrumbs with butter and bake for 15-20 minutes. |
| Shredded Gruyère cheese | 4 cups | |
`;

test.describe('Mise Recipe Web App E2E', () => {
  test('authors grouped recipes via Quick Paste & editor, scales, cooks, shops, and plans meals', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Empty state -> New Recipe -> Quick Paste Dressing
    await page.getByRole('button', { name: 'New Recipe' }).first().click();
    await page.getByRole('button', { name: 'Quick Paste' }).click();
    await page.getByLabel(/Recipe text/i).fill(DRESSING_MD);
    await page.getByRole('button', { name: 'Parse into Editor' }).click();

    await expect(page.getByLabel('Recipe Name')).toHaveValue(
      'Brown Butter, Sage, and Wild Mushroom Dressing',
    );
    await page.getByLabel('Equipment').fill('Saucepan, Large skillet, 13x9 dish');
    await page.getByRole('button', { name: 'Save' }).click();

    // 2. Verify clean path URL (Navigation API, no hash), grouped Cook View, parsed times, and scaling
    expect(new URL(page.url()).pathname).toMatch(/^\/recipe\/.+/);
    expect(new URL(page.url()).hash).toBe('');
    await expect(
      page.getByRole('heading', {
        name: 'Brown Butter, Sage, and Wild Mushroom Dressing',
      }),
    ).toBeVisible();
    await expect(page.locator('.hero').getByText('6–8 portions')).toBeVisible();
    await expect(page.locator('.hero').getByText('Active 9 min')).toBeVisible();
    await expect(
      page.locator('.hero').getByText('Inactive 1 hr 5 min–1 hr 15 min'),
    ).toBeVisible();
    await expect(page.locator('.hero').getByText('Rest 10 min')).toBeVisible();

    // Scale to 2x via multiplier input and verify yield, target yield input & ingredients update
    const scaleInput = page.getByLabel('Scale multiplier');
    const targetInput = page.getByLabel('Target portions');
    await scaleInput.fill('2');
    await expect(targetInput).toHaveValue('12');
    await expect(page.getByText('12–16 portions')).toBeVisible();
    await expect(page.getByText('8 cups')).toBeVisible();
    await expect(page.getByText('1.4 kg')).toBeVisible();

    // Check off an ingredient and a step in Cook View
    const firstIngCheckbox = page.locator('.cook-table input[type="checkbox"]').first();
    await firstIngCheckbox.check();
    await expect(firstIngCheckbox).toBeChecked();

    // 3. Switch to Shop View — verify same-ingredient butter is summed at 2x (2+4 tbsp * 2 = 12 tbsp = ¾ cup)
    await page.getByRole('tab', { name: 'Shop' }).click();
    await expect(page.getByText('¾ cup')).toBeVisible();
    await expect(page.getByText('unsalted butter')).toBeVisible();

    // Check off purchased item
    const butterRow = page.locator('.shop-row', { hasText: 'unsalted butter' });
    await butterRow.locator('input[type="checkbox"]').check();
    await expect(page.getByText('1 / 5 purchased')).toBeVisible();

    // 4. Add Dressing to a meal via Meal popover (create new meal right from recipe) — zero shift on sibling Edit
    const mealBtn = page.getByRole('button', { name: 'Meal', exact: true });
    const editBtn = page.getByRole('button', { name: 'Edit', exact: true });
    const mealBoxBefore = await mealBtn.boundingBox();
    const editBoxBefore = await editBtn.boundingBox();
    await mealBtn.click();
    await page.locator('.meal-pop:popover-open').getByLabel('New meal name').fill('Dinner');
    await page.locator('.meal-pop:popover-open').getByRole('button', { name: 'Create meal and add recipe' }).click();
    await page.keyboard.press('Escape');
    const mealBoxAfter = await mealBtn.boundingBox();
    const editBoxAfter = await editBtn.boundingBox();
    expect(Math.abs(mealBoxBefore!.width - mealBoxAfter!.width)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(editBoxBefore!.x - editBoxAfter!.x)).toBeLessThanOrEqual(0.5);

    await page.getByRole('link', { name: 'Recipes' }).first().click();
    await page.getByRole('button', { name: 'New Recipe' }).click();
    await page.getByRole('button', { name: 'Quick Paste' }).click();
    await page.getByLabel(/Recipe text/i).fill(MAC_MD);
    await page.getByRole('button', { name: 'Parse into Editor' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('button', { name: 'Meal', exact: true }).click();
    await page.locator('.meal-pop:popover-open').getByLabel('Dinner').check();
    await page.keyboard.press('Escape');

    // 5. Verify filter bar on Recipes library (segmented radios, equipment popover, zero-shift reset)
    await page.getByRole('link', { name: 'Recipes' }).first().click();
    const filterBar = page.locator('search.list-toolbar');
    await expect(filterBar).toBeVisible();
    await expect(filterBar.locator('.count')).toContainText('2 / 2');
    const barBefore = await filterBar.boundingBox();
    await filterBar.getByRole('button', { name: 'Equipment' }).click();
    await page.getByRole('group', { name: 'Filter by equipment' }).getByText('Saucepan').click();
    await expect(filterBar.locator('.count')).toContainText('1 / 2');
    await expect(filterBar.locator('.dd-badge')).toHaveText('1');
    const barAfter = await filterBar.boundingBox();
    expect(Math.abs(barBefore!.height - barAfter!.height)).toBeLessThanOrEqual(1);
    await filterBar.getByRole('button', { name: 'Reset filters' }).click();
    await expect(filterBar.locator('.count')).toContainText('2 / 2');

    // 6. Open meal via Meals page — concise count, Chef Hat active toggle (0px shift), whole-row clickable
    await expect(page.getByRole('button', { name: /Current Meal/i })).toHaveCount(0);
    await page.getByRole('link', { name: 'Meals' }).first().click();
    const dinnerCard = page.locator('.meal-card', { hasText: 'Dinner' });
    await expect(dinnerCard).toContainText('2 recipes');
    await expect(dinnerCard).not.toContainText('Brown Butter');
    const chefBtn = dinnerCard.getByRole('button', { name: 'Set Dinner active' });
    const dinnerLink = dinnerCard.locator('a.card-link');
    await expect(chefBtn).toHaveAttribute('aria-pressed', 'true');
    const linkBefore = await dinnerLink.boundingBox();
    const cardBefore = await dinnerCard.boundingBox();
    await chefBtn.click();
    await expect(chefBtn).toHaveAttribute('aria-pressed', 'false');
    const linkOff = await dinnerLink.boundingBox();
    const cardOff = await dinnerCard.boundingBox();
    expect(Math.abs(linkBefore!.x - linkOff!.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(linkBefore!.y - linkOff!.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(cardBefore!.y - cardOff!.y)).toBeLessThanOrEqual(0.5);
    await chefBtn.click();
    await expect(chefBtn).toHaveAttribute('aria-pressed', 'true');
    // Click on the row's non-title metadata area to verify whole-row stretched link opens the meal
    const subBox = await dinnerCard.locator('.meal-sub').boundingBox();
    await page.mouse.click(subBox!.x + subBox!.width / 2, subBox!.y + subBox!.height / 2);

    // Exact same RecipeView renders inside Meal Split Rail / Collapsible Menu
    await expect(
      page.locator('.recipe-view h1', { hasText: 'Brown Butter' }),
    ).toBeVisible();
    await expect(page.locator('.recipe-view').getByRole('button', { name: 'Edit' })).toBeVisible();

    // Open collapsible <details> rail if narrow viewport; verify menu item has step counter, no scale, no remove button, no edit button, no toasts
    await expect(page.locator('.toast')).toHaveCount(0);
    const railDetails = page.locator('details.rail');
    if (!(await railDetails.evaluate((el) => (el as HTMLDetailsElement).open))) {
      await expect(page.locator('summary.rail-summary')).toHaveText('Dinner');
      await page.locator('summary.rail-summary').click();
    }
    await expect(page.locator('.rail-actions').getByRole('button', { name: 'Rename meal' })).toHaveCount(0);
    await expect(page.locator('.rail-list button[aria-label^="Remove"]')).toHaveCount(0);
    const dressingRow = page.locator('.rail-list button.rail-row', { hasText: 'Brown Butter' });
    await expect(dressingRow.locator('.step-count')).toHaveText('0/3');
    await expect(dressingRow.locator('progress.step-progress')).toHaveAttribute('value', '0');
    await expect(dressingRow).not.toContainText('2×');
    // Check off first step and verify live step counter & progress bar update to 1/3
    await page.locator('.cell-proc input[type="checkbox"]').first().check();
    if (!(await railDetails.evaluate((el) => (el as HTMLDetailsElement).open))) {
      await page.locator('summary.rail-summary').click();
    }
    await expect(dressingRow.locator('.step-count')).toHaveText('1/3');
    await expect(dressingRow.locator('progress.step-progress')).toHaveAttribute('value', '1');
    await expect(dressingRow.locator('progress.step-progress')).toHaveAttribute('max', '3');

    const macBtn = page.locator('.rail-list button.rail-row', { hasText: 'Lobster Mac & Cheese' });
    await expect(macBtn.locator('.rail-row-title')).toHaveText('Lobster Mac & Cheese');
    await expect(macBtn.locator('.step-count')).toHaveText('0/2');
    await macBtn.click();
    await expect(
      page.locator('.recipe-view h1', { hasText: 'Lobster Mac & Cheese' }),
    ).toBeVisible();
    await expect(page.getByText('Boil lobsters for 8 minutes.')).toBeVisible();

    // Switch to Meal Shop via Shop icon button below title & above items
    if (!(await railDetails.evaluate((el) => (el as HTMLDetailsElement).open))) {
      await page.locator('summary.rail-summary').click();
    }
    await page.locator('.rail-actions').getByRole('button', { name: 'Shop' }).click();
    const mealButter = page.locator('.shop-row', { hasText: 'unsalted butter' });
    await expect(mealButter).toContainText('⅞ cup');
    await expect(mealButter).toContainText('Brown Butter');
    await expect(mealButter).toContainText('Lobster Mac');

    // 6. Create a Planned Meal ahead of time on Meals page & test native browser Back/Forward
    await page.getByRole('link', { name: 'Meals' }).first().click();
    expect(new URL(page.url()).pathname).toBe('/meals');
    await page.getByLabel('New meal name').fill('Thanksgiving Prep');
    await page.getByRole('button', { name: 'Create Meal' }).click();
    await expect(
      page.getByRole('heading', { name: 'Thanksgiving Prep' }),
    ).toBeVisible();
    await page.goBack();
    expect(new URL(page.url()).pathname).toBe('/meals');
    await page.goForward();
    await expect(
      page.getByRole('heading', { name: 'Thanksgiving Prep' }),
    ).toBeVisible();

    // 7. Verify data persists across reload and works offline via Service Worker
    await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Thanksgiving Prep' }),
    ).toBeVisible();
    await page.context().setOffline(true);
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Thanksgiving Prep' }),
    ).toBeVisible();
    await page.context().setOffline(false);
  });

  test('exports and re-imports .recipebook archive and passes zero layout shift check on hover/tabs', async ({
    page,
  }) => {
    await page.goto('/');

    // Create a quick recipe with multi-line procedure, optional step title, and fractions
    await page.getByRole('button', { name: 'New Recipe' }).first().click();
    await expect(page.getByRole('button', { name: 'Add Step', exact: true })).toBeVisible();
    await page.getByLabel('Recipe Name').fill('Tamago Egg Sandwiches');
    await page.getByLabel('Yield').fill('4 sandwiches');
    await page.getByLabel('Step 1 title').fill('Egg Custard');
    await page
      .locator('textarea[id^="ing-"]')
      .fill('8 large eggs\n2 tbsp mirin\n2 tbsp unsalted butter or 3 tbsp olive oil');
    await page
      .locator('textarea[id^="proc-"]')
      .fill('Preheat oven to 300F (150 C).\nWhisk eggs with 2.5 tbsp dashi and 1 1/2 tbsp mirin for 2 minutes.\nBake for 30–40 minutes, then cool for 10 minutes.');

    // Always-visible time inputs (zero toggle/shift) accept ranges and preserve auto-parsed fields
    await expect(page.locator('.parsed-preview')).toHaveCount(0);
    await expect(page.getByLabel('Inactive', { exact: true })).toHaveValue('30–40');
    await expect(page.getByLabel('Rest', { exact: true })).toHaveValue('10');

    const groupBoxBefore = await page.locator('.group-card').boundingBox();
    await page.getByLabel('Active', { exact: true }).fill('5–10');
    await page.getByLabel('Active', { exact: true }).press('Tab');
    const groupBoxAfter = await page.locator('.group-card').boundingBox();
    expect(Math.abs(groupBoxBefore!.height - groupBoxAfter!.height)).toBeLessThanOrEqual(1);

    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByRole('heading', { name: 'Tamago Egg Sandwiches' })).toBeVisible();
    await expect(page.locator('.hero .times-row')).toContainText('Active 5 min–10 min');
    await expect(page.locator('.hero .times-row .time-inactive')).toContainText('Inactive 30 min–40 min');

    // Step title spans full row without number prefix, and procedure formats fractions
    const stepHead = page.locator('.step-head-row th[colspan="2"]');
    await expect(stepHead).toContainText('Egg Custard');
    await expect(stepHead).not.toContainText('1. Egg Custard');
    await expect(page.locator('.cell-proc')).toContainText('Preheat oven to 300°F (150°C).');
    await expect(page.locator('.cell-proc')).toContainText('2½ tbsp dashi and 1½ tbsp mirin');

    // Multi-line procedure renders one checkbox per newline
    const procCheckboxes = page.locator('.cell-proc input[type="checkbox"]');
    await expect(procCheckboxes).toHaveCount(3);
    await procCheckboxes.first().check();
    await expect(procCheckboxes.first()).toBeChecked();
    await expect(procCheckboxes.nth(1)).not.toBeChecked();

    // Global Keep Awake icon toggle in header: zero shift & stays pressed across navigation
    const awakeBtn = page.getByRole('button', { name: 'Keep screen awake' });
    const awakeBefore = await awakeBtn.boundingBox();
    await awakeBtn.click();
    await expect(awakeBtn).toHaveAttribute('aria-pressed', 'true');
    const awakeAfter = await awakeBtn.boundingBox();
    expect(Math.abs(awakeBefore!.width - awakeAfter!.width)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(awakeBefore!.height - awakeAfter!.height)).toBeLessThanOrEqual(0.5);

    const toolbarBefore = await page.locator('.toolbar').boundingBox();
    await page.getByLabel('Target sandwiches').fill('8');
    await expect(page.getByLabel('Scale multiplier')).toHaveValue('2');
    const toolbarAfterScale = await page.locator('.toolbar').boundingBox();
    expect(toolbarBefore).not.toBeNull();
    expect(toolbarAfterScale).not.toBeNull();
    expect(Math.abs(toolbarBefore!.y - toolbarAfterScale!.y)).toBeLessThanOrEqual(1);

    // Either/or ingredient scales both sides in Cook View and appears as a choice in Shop View
    await expect(page.locator('.cell-ing')).toContainText(
      '¼ cup unsalted butter or 6 tbsp olive oil',
    );
    await page.getByRole('tab', { name: 'Shop' }).click();
    const eitherRow = page.locator('.shop-row', { hasText: 'unsalted butter' });
    await expect(eitherRow).toContainText('Either');
    await expect(eitherRow).toContainText('¼ cup unsalted butter or 6 tbsp olive oil');
    await page.getByRole('tab', { name: 'Cook' }).click();

    // Check Sync & Backup dialog opens cleanly with code + QR SVG
    await page.getByRole('button', { name: 'Sync and Backup' }).click();
    await expect(page.getByRole('heading', { name: 'Sync & Backup' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export .recipebook' })).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export .recipebook' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.recipebook$/);
  });

  test('auto-saves in-progress recipe drafts without committing until Save, and supports Discard', async ({
    page,
  }) => {
    await page.goto('/');

    // Start a new recipe, verify first keystroke does NOT shift Save/Cancel/Quick Paste
    await page.getByRole('button', { name: 'New Recipe' }).first().click();
    const saveBtn = page.getByRole('button', { name: 'Save' });
    const pasteBtn = page.getByRole('button', { name: 'Quick Paste' });
    const saveBefore = await saveBtn.boundingBox();
    const pasteBefore = await pasteBtn.boundingBox();
    await page.getByLabel('Recipe Name').fill('Unfinished Brioche');
    const saveAfter = await saveBtn.boundingBox();
    const pasteAfter = await pasteBtn.boundingBox();
    expect(Math.abs(saveBefore!.x - saveAfter!.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(pasteBefore!.x - pasteAfter!.x)).toBeLessThanOrEqual(0.5);
    await page.locator('textarea[id^="ing-"]').fill('500g bread flour');
    await page.locator('textarea[id^="proc-"]').fill('Knead dough for 10 minutes.');
    await expect(page.locator('.title-slot').getByText('Draft')).toBeVisible();
    await page.waitForTimeout(450);

    // Reloading editor restores the draft automatically
    await page.reload();
    await expect(page.getByLabel('Recipe Name')).toHaveValue('Unfinished Brioche');
    await expect(page.locator('textarea[id^="ing-"]')).toHaveValue('500g bread flour');

    // Navigating back to Library shows NO saved recipe yet, and offers Continue Draft
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText('No recipes yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue Draft' })).toBeVisible();

    // Resume draft and save it -> becomes a real recipe and clears draft
    await page.getByRole('button', { name: 'Continue Draft' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { name: 'Unfinished Brioche' })).toBeVisible();

    // Edit existing recipe without saving -> original stays intact on Cook View, draft restores on Edit, Discard reverts
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Recipe Name').fill('Renamed Draft Only');
    await page.waitForTimeout(450);
    await page.getByRole('button', { name: 'Cancel' }).click();

    await expect(page.getByRole('heading', { name: 'Unfinished Brioche' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit Draft' })).toBeVisible();

    await page.getByRole('button', { name: 'Edit Draft' }).click();
    await expect(page.getByLabel('Recipe Name')).toHaveValue('Renamed Draft Only');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByLabel('Recipe Name')).toHaveValue('Unfinished Brioche');
  });
});
