import { expect, test, type Locator } from '@playwright/test';

const TAN_COLORS = new Set([
  'rgb(239, 224, 198)', // --bg #efe0c6
  'rgb(229, 210, 178)', // --surface-subtle #e5d2b2
  'rgb(220, 197, 160)', // --surface-hover #dcc5a0
  'rgb(246, 226, 184)', // old gold-surface mix #f6e2b8
]);

async function assertHoverNoTanNoShift(locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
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

interface SeedRecipe {
  name: string;
  yieldInput: string;
  steps: Array<{ title?: string; ingredients: string; procedure: string }>;
}

const SAMPLE_RECIPE_1: SeedRecipe = {
  name: 'Brown Butter, Sage, and Wild Mushroom Dressing',
  yieldInput: '6 portions',
  steps: [
    {
      title: 'Infuse mushroom stock',
      ingredients:
        '4 cups mushroom stock\n5 dried shiitake mushrooms, stems removed and thinly sliced lengthwise',
      procedure:
        'Simmer mushroom stock and dried shiitake mushrooms gently over medium-low heat for 15 minutes until deeply aromatic and reduced slightly.',
    },
    {
      title: 'Sauté aromatics',
      ingredients: '2 tbsp unsalted butter\n1 large yellow onion, finely chopped',
      procedure:
        'Sauté yellow onion with a pinch of kosher salt until translucent and fragrant (about 4 minutes).',
    },
    {
      title: 'Bake dressing',
      ingredients: '3 tbsp fresh sage leaves, finely minced',
      procedure:
        'Fold fresh sage and toasted bread cubes into warm dressing and bake for 45 minutes until golden brown on top.',
    },
  ],
};

const SAMPLE_RECIPE_2: SeedRecipe = {
  name: 'Mashed Potatoes',
  yieldInput: '4 portions',
  steps: [
    {
      ingredients: '2 lb Yukon Gold potatoes, peeled and cubed',
      procedure: 'Boil potatoes in salted water for 15 minutes.',
    },
    {
      ingredients: '4 tbsp unsalted butter',
      procedure: 'Mash potatoes with butter and warm cream until smooth.',
    },
  ],
};

const SAMPLE_RECIPE_3: SeedRecipe = {
  name: 'Quick Green Salad',
  yieldInput: '2 servings',
  steps: [
    {
      ingredients: '4 cups mixed baby greens',
      procedure: 'Toss greens lightly with olive oil and flaky sea salt.',
    },
  ],
};

test('verifies hover states, meals list, per-meal scaling, grocery list layout, and inset stacked divider', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/');

  // Root canvas is solid espresso (#24150b) at all viewports (iOS & macOS Safari installs) while .app-shell paints warm tan,
  // and no legacy apple-mobile-web-app-status-bar-style / viewport-fit=cover tags trigger iOS 26/27 status-bar scrim overlap.
  const desktopCanvas = await page.evaluate(() => {
    const header = document.querySelector('.spine-rail')!;
    const main = document.querySelector('.main-shell')!;
    const hRect = header.getBoundingClientRect();
    const mRect = main.getBoundingClientRect();
    return {
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      shellBg: getComputedStyle(document.querySelector('.app-shell')!).backgroundColor,
      headerPosition: getComputedStyle(header).position,
      headerLeft: hRect.left,
      headerTop: hRect.top,
      headerRight: hRect.right,
      mainLeft: mRect.left,
      viewportContent:
        document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
      hasLegacyStatusBarStyle: Boolean(
        document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]'),
      ),
      hasLegacyAppleCapable: Boolean(
        document.querySelector('meta[name="apple-mobile-web-app-capable"]'),
      ),
    };
  });
  expect(desktopCanvas.htmlBg).toBe('rgb(36, 21, 11)');
  expect(desktopCanvas.bodyBg).toBe('rgb(36, 21, 11)');
  expect(desktopCanvas.shellBg).toBe('rgb(239, 224, 198)');
  expect(desktopCanvas.headerPosition).toBe('fixed');
  expect(desktopCanvas.headerLeft).toBe(0);
  expect(desktopCanvas.headerTop).toBe(0);
  expect(desktopCanvas.mainLeft).toBeGreaterThanOrEqual(desktopCanvas.headerRight - 0.5);
  expect(desktopCanvas.viewportContent).not.toContain('viewport-fit=cover');
  expect(desktopCanvas.hasLegacyStatusBarStyle).toBe(false);
  expect(desktopCanvas.hasLegacyAppleCapable).toBe(false);

  // Seed three recipes through the redesigned New Recipe editor (no Quick Paste)
  for (let rIdx = 0; rIdx < 3; rIdx++) {
    const seed = [SAMPLE_RECIPE_1, SAMPLE_RECIPE_2, SAMPLE_RECIPE_3][rIdx];
    await page.getByRole('button', { name: 'New Recipe' }).first().click();

    // Quick Paste is completely removed
    await expect(page.getByRole('button', { name: /Quick Paste/i })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'New Recipe' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();

    // On 1-step empty editor, step action bar is cleanly hidden
    await expect(page.locator('.step-controls')).toHaveCount(0);

    // Measure card top before typing to verify zero layout shift when Cancel -> Discard
    const cardTopBefore = (await page.locator('.index-meta-card').boundingBox())!.y;

    await page.getByLabel('Recipe Name').fill(seed.name);
    await expect(page.getByRole('heading', { level: 1, name: seed.name })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Discard' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();

    if (rIdx === 0) {
      // Verify alignment & sizing invariants on redesigned editor
      const editorMetrics = await page.evaluate(() => {
        const b = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
        const diff = b('.diff-seg');
        const equip = b('input[name="equipment"]');
        const title = b('.step-title-input');
        const ing = b('textarea[name="step-1-ingredients"]');
        return {
          diffHeightDelta: Math.abs(diff.height - equip.height),
          diffTopDelta: Math.abs(diff.top - equip.top),
          stepLeftDelta: Math.abs(title.left - ing.left),
        };
      });
      expect(editorMetrics.diffHeightDelta).toBeLessThanOrEqual(0.5);
      expect(editorMetrics.diffTopDelta).toBeLessThanOrEqual(0.5);
      expect(editorMetrics.stepLeftDelta).toBeLessThanOrEqual(0.5);

      await assertHoverNoTanNoShift(page.locator('.diff-opt').first());
      await assertHoverNoTanNoShift(page.getByRole('button', { name: 'Add Step' }).last());
    }

    if (rIdx === 2) {
      // Short single-line title verifies 0px card shift between Clean and Draft
      const cardTopAfter = (await page.locator('.index-meta-card').boundingBox())!.y;
      expect(Math.abs(cardTopAfter - cardTopBefore)).toBeLessThanOrEqual(0.5);

      // Desktop (1280px): a title just wider than 1 line + buttons fills line 1 across the header (no text-wrap: balance half-chop)
      await page
        .getByLabel('Recipe Name')
        .fill('This is my awesome title of my thing, I wish it the best');
      const desktopWrap = await page.evaluate(() => {
        const head = document.querySelector('.ed-head')!.getBoundingClientRect();
        const titleEl = document.querySelector('.ed-title')!;
        const actions = document.querySelector('.ed-actions')!.getBoundingClientRect();
        const walker = document.createTreeWalker(titleEl, NodeFilter.SHOW_TEXT);
        const rects: DOMRect[] = [];
        let n: Node | null;
        while ((n = walker.nextNode())) {
          if (!n.textContent?.trim()) continue;
          const r = document.createRange();
          r.selectNodeContents(n);
          for (const rect of r.getClientRects()) {
            if (rect.width > 1 && rect.height > 1) rects.push(rect);
          }
        }
        const firstLineFill = rects[0].width / head.width;
        const last = rects[rects.length - 1];
        return {
          textWrap: getComputedStyle(titleEl).textWrap,
          firstLineFill,
          lastSharesBottomRow:
            last.right <= actions.left - 4 && Math.abs(last.bottom - actions.bottom) <= 6,
        };
      });
      expect(desktopWrap.textWrap).toBe('wrap');
      expect(desktopWrap.firstLineFill).toBeGreaterThan(0.75);
      expect(desktopWrap.lastSharesBottomRow).toBe(true);

      // Mid-width (600px): upper line above bottom-right buttons keeps clean vertical clearance (no top-of-button collision)
      await page.setViewportSize({ width: 600, height: 812 });
      const midClearance = await page.evaluate(() => {
        const titleEl = document.querySelector('.ed-title')!;
        const actions = document.querySelector('.ed-actions')!.getBoundingClientRect();
        const walker = document.createTreeWalker(titleEl, NodeFilter.SHOW_TEXT);
        let overlaps = false;
        let minVertGap = Infinity;
        let n: Node | null;
        while ((n = walker.nextNode())) {
          if (!n.textContent?.trim()) continue;
          const r = document.createRange();
          r.selectNodeContents(n);
          for (const rect of r.getClientRects()) {
            if (rect.width <= 1 || rect.height <= 1) continue;
            const vo = Math.min(rect.bottom, actions.bottom) - Math.max(rect.top, actions.top);
            const ho = rect.right - actions.left;
            if (vo > 0 && ho > 0) overlaps = true;
            if (rect.bottom <= actions.top + 10 && ho > 0 && rect.top < actions.top - 10) {
              minVertGap = Math.min(minVertGap, actions.top - rect.bottom);
            }
          }
        }
        return { overlaps, minVertGap };
      });
      expect(midClearance.overlaps).toBe(false);
      expect(midClearance.minVertGap).toBeGreaterThanOrEqual(4);

      // Mobile (375px): sleek button height, New Recipe shares line 1, and multi-line titles wrap up around bottom-right buttons
      await page.setViewportSize({ width: 375, height: 812 });
      await page.getByLabel('Recipe Name').fill('');
      const shortWrap = await page.evaluate(() => {
        const title = document.querySelector('.ed-title')!.getBoundingClientRect();
        const actions = document.querySelector('.ed-actions')!.getBoundingClientRect();
        const save = document.querySelector('.btn-save')!.getBoundingClientRect();
        return {
          sameRow: Math.abs(title.top - actions.top) <= 6 && Math.abs(title.bottom - actions.bottom) <= 6,
          saveHeight: Math.round(save.height),
        };
      });
      expect(shortWrap.sameRow).toBe(true);
      expect(shortWrap.saveHeight).toBeLessThanOrEqual(34);

      for (const [sampleTitle, expectFullWidthTop] of [
        ['Roasted Cauliflower', false],
        ['Cast-Iron Skillet Cheddar Cornbread', true],
        ['Brown Butter, Sage, and Wild Mushroom Dressing', true],
      ] as const) {
        await page.getByLabel('Recipe Name').fill(sampleTitle);
        await expect(page.getByRole('heading', { level: 1, name: sampleTitle })).toBeVisible();
        const metrics = await page.evaluate(() => {
          const head = document.querySelector('.ed-head')!.getBoundingClientRect();
          const titleEl = document.querySelector('.ed-title')!;
          const actions = document.querySelector('.ed-actions')!.getBoundingClientRect();
          const walker = document.createTreeWalker(titleEl, NodeFilter.SHOW_TEXT);
          const rects: DOMRect[] = [];
          let n: Node | null;
          while ((n = walker.nextNode())) {
            if (!n.textContent?.trim()) continue;
            const r = document.createRange();
            r.selectNodeContents(n);
            for (const rect of r.getClientRects()) {
              if (rect.width > 1 && rect.height > 1) rects.push(rect);
            }
          }
          const last = rects[rects.length - 1];
          const upperRight = Math.max(...rects.slice(0, -1).map((r) => r.right));
          const collides = rects.some(
            (r) =>
              Math.min(r.bottom, actions.bottom) - Math.max(r.top, actions.top) > 4 &&
              r.right > actions.left - 4,
          );
          return {
            rectCount: rects.length,
            upperRightOverActions: upperRight > actions.left,
            lastSharesBottomRow:
              last.right <= actions.left - 4 && Math.abs(last.bottom - actions.bottom) <= 6,
            collides,
            fitsInsideHeader: last.bottom <= head.bottom && actions.bottom <= head.bottom,
          };
        });
        expect(metrics.rectCount).toBeGreaterThanOrEqual(2);
        if (expectFullWidthTop) expect(metrics.upperRightOverActions).toBe(true);
        expect(metrics.lastSharesBottomRow).toBe(true);
        expect(metrics.collides).toBe(false);
        expect(metrics.fitsInsideHeader).toBe(true);
      }

      await page.getByLabel('Recipe Name').fill(seed.name);
      await page.setViewportSize({ width: 1280, height: 860 });
    }

    await page.getByLabel('Yield').fill(seed.yieldInput);

    for (let sIdx = 0; sIdx < seed.steps.length; sIdx++) {
      if (sIdx > 0) {
        await page.getByRole('button', { name: 'Add Step' }).last().click();
      }
      const step = seed.steps[sIdx];
      const card = page.locator('section.step-card').nth(sIdx);
      if (step.title) {
        await card.getByLabel(`Step ${sIdx + 1} title`).fill(step.title);
      }
      await card.getByLabel('Ingredients').fill(step.ingredients);
      await card.getByLabel('Procedure').fill(step.procedure);
    }

    if (rIdx === 0) {
      // Multi-step: step controls appear, match title height, and pass non-tan hover check
      const stepCtrlDelta = await page.evaluate(() => {
        const title = document.querySelector('.step-title-input')!.getBoundingClientRect();
        const ctrl = document.querySelector('.step-controls')!.getBoundingClientRect();
        return Math.abs(title.height - ctrl.height);
      });
      expect(stepCtrlDelta).toBeLessThanOrEqual(0.5);
      await assertHoverNoTanNoShift(
        page.locator('.step-controls').first().getByRole('button', { name: 'Move step down' }),
      );
    }

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('tab', { name: 'Cook' })).toBeVisible();
    await page.getByRole('link', { name: 'Recipes', exact: true }).click();
  }

  // 1. Recipe cards: spacious horizontal Band & Spine layout >= 500px container (530px+ viewport), vertical < 500px
  const card1280 = await page
    .locator('article.card', { hasText: 'Brown Butter' })
    .evaluate((card) => {
      const media = card.querySelector('.card-media')!.getBoundingClientRect();
      const top = card.querySelector('.card-top')!.getBoundingClientRect();
      const spec = card.querySelector('.card-spec')!.getBoundingClientRect();
      return {
        cardWidth: Math.round(card.getBoundingClientRect().width),
        mediaLeftOfTop: media.right <= top.left + 1,
        topLeftOfSpec: top.right <= spec.left + 1,
      };
    });
  expect(card1280.cardWidth).toBeGreaterThanOrEqual(800);
  expect(card1280.mediaLeftOfTop).toBe(true);
  expect(card1280.topLeftOfSpec).toBe(true);

  // At 530px viewport (container ~506px >= 500px): horizontal layout kicks in
  await page.setViewportSize({ width: 530, height: 900 });
  const card530 = await page
    .locator('article.card', { hasText: 'Brown Butter' })
    .evaluate((card) => {
      const media = card.querySelector('.card-media')!.getBoundingClientRect();
      const top = card.querySelector('.card-top')!.getBoundingClientRect();
      const spec = card.querySelector('.card-spec')!.getBoundingClientRect();
      return {
        mediaLeftOfTop: media.right <= top.left + 1,
        topLeftOfSpec: top.right <= spec.left + 1,
      };
    });
  expect(card530.mediaLeftOfTop).toBe(true);
  expect(card530.topLeftOfSpec).toBe(true);

  // At 450px viewport (container ~426px < 500px): stacked vertical card layout
  await page.setViewportSize({ width: 450, height: 900 });
  const card450 = await page
    .locator('article.card', { hasText: 'Brown Butter' })
    .evaluate((card) => {
      const media = card.querySelector('.card-media')!.getBoundingClientRect();
      const top = card.querySelector('.card-top')!.getBoundingClientRect();
      return {
        mediaAboveTop: media.bottom <= top.top + 1,
      };
    });
  expect(card450.mediaAboveTop).toBe(true);

  await page.setViewportSize({ width: 1280, height: 860 });

  // 1b. Filter bar: single-select facets collapsed into accessible anchored popovers
  const diffTrigger = page.getByRole('button', { name: 'Difficulty' });
  const ratingTrigger = page.getByRole('button', { name: 'Rating' });
  const sortTrigger = page.getByRole('button', { name: 'Sort: Recent' });
  await expect(diffTrigger).toBeVisible();
  await expect(ratingTrigger).toBeVisible();
  await expect(sortTrigger).toBeVisible();
  await assertHoverNoTanNoShift(diffTrigger);
  await assertHoverNoTanNoShift(sortTrigger);

  // Keyboard open + ArrowDown + Enter selects option, updates trigger, and restores focus
  await sortTrigger.focus();
  await page.keyboard.press('ArrowDown');
  const sortListbox = page.getByRole('listbox', { name: 'Sort' });
  await expect(sortListbox).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(sortListbox).toBeHidden();
  await expect(page.getByRole('button', { name: 'Sort: Name' })).toBeFocused();

  // Difficulty filter popover selects Medium, marks active, and resets cleanly
  await diffTrigger.click();
  const diffListbox = page.getByRole('listbox', { name: 'Difficulty' });
  await expect(diffListbox).toBeVisible();
  await diffListbox.getByRole('option', { name: 'Medium' }).click();
  await expect(page.getByRole('button', { name: 'Difficulty: Medium' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(page.getByRole('button', { name: 'Difficulty' })).toBeVisible();

  // Recipe card buttons: no tan hover, zero layout shift
  const firstCard = page.locator('article.card').first();
  await expect(firstCard).toBeVisible();
  await assertHoverNoTanNoShift(firstCard.getByRole('button', { name: 'Meal' }));
  await assertHoverNoTanNoShift(firstCard.getByRole('button', { name: /^Favorite / }));
  await assertHoverNoTanNoShift(firstCard.getByRole('link', { name: /^Shop / }));

  // Create two meals and add both recipes to Meal 1 and recipe 1 to Meal 2
  await page.getByRole('link', { name: 'Meals', exact: true }).click();
  await page.getByRole('button', { name: 'New Meal' }).click();
  await page.getByRole('dialog', { name: 'New Meal' }).getByLabel(/Name/).fill('Thanksgiving Dinner');
  await page.getByRole('dialog', { name: 'New Meal' }).getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#meal-name-input')).toHaveValue('Thanksgiving Dinner');

  await page.getByRole('button', { name: 'Add Recipes', exact: true }).click();
  const picker = page.locator('dialog[open]');
  await assertHoverNoTanNoShift(picker.locator('label.row').first());
  await picker.getByLabel('Brown Butter, Sage, and Wild Mushroom Dressing').check();
  await picker.getByLabel('Mashed Potatoes').check();
  await picker.getByRole('button', { name: 'Close' }).click();

  // Create Meal 2 containing the same recipe
  await page.getByRole('link', { name: 'Meals', exact: true }).click();
  await page.getByRole('button', { name: 'New Meal' }).click();
  await page.getByRole('dialog', { name: 'New Meal' }).getByLabel(/Name/).fill('Sunday Supper');
  await page.getByRole('dialog', { name: 'New Meal' }).getByRole('button', { name: 'Create' }).click();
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

  // 4. Small screen (573px): checkboxes stay pinned & centered to 1st line of wrapped text
  await page.setViewportSize({ width: 573, height: 812 });
  const cbAlign573 = await page.locator('.cook-table .check-row').evaluateAll((rows) =>
    rows.map((row) => {
      const cb = row.querySelector('input[type="checkbox"]')!;
      const text = row.querySelector('.row-text')!;
      const cbRect = cb.getBoundingClientRect();
      const textRect = text.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(row).lineHeight);
      const firstLineCenter = textRect.top + lh / 2;
      const cbCenter = cbRect.top + cbRect.height / 2;
      return {
        lines: textRect.height / lh,
        delta: Math.abs(cbCenter - firstLineCenter),
      };
    }),
  );
  const multiLineRows = cbAlign573.filter((r) => r.lines >= 1.8);
  expect(multiLineRows.length).toBeGreaterThanOrEqual(2);
  for (const r of cbAlign573) {
    expect(r.delta).toBeLessThanOrEqual(2);
  }

  // 5. Mobile viewport (375x812): solid espresso fixed header + root canvas, stacked divider, grocery list
  await page.setViewportSize({ width: 375, height: 812 });

  const mobileHeaderCheck = await page.evaluate(() => {
    const header = document.querySelector('.spine-rail')!;
    const main = document.querySelector('.main-shell')!;
    const hRect = header.getBoundingClientRect();
    const mRect = main.getBoundingClientRect();
    return {
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      headerPosition: getComputedStyle(header).position,
      headerBg: getComputedStyle(header).backgroundColor,
      headerTop: hRect.top,
      headerBottom: hRect.bottom,
      mainPaddingTop: parseFloat(getComputedStyle(main).paddingTop),
      mainTop: mRect.top,
    };
  });
  expect(mobileHeaderCheck.htmlBg).toBe('rgb(36, 21, 11)');
  expect(mobileHeaderCheck.bodyBg).toBe('rgb(36, 21, 11)');
  expect(mobileHeaderCheck.headerPosition).toBe('fixed');
  expect(mobileHeaderCheck.headerBg).toBe('rgb(36, 21, 11)');
  expect(mobileHeaderCheck.headerTop).toBe(0);
  expect(mobileHeaderCheck.mainPaddingTop).toBeGreaterThanOrEqual(
    mobileHeaderCheck.headerBottom,
  );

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

  // 5. Sync page: auto-inserts dash while typing device code and supports clean backspacing
  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawerSync = page.locator('#mobile-nav-drawer').getByRole('link', { name: 'Sync & Backup' });
  await expect(drawerSync).toBeVisible();
  await drawerSync.click();
  await page.waitForFunction(
    () => !(document.getElementById('mobile-nav-drawer') as HTMLDialogElement).open,
  );
  const codeInput = page.locator('#sync-code-input');
  await expect(codeInput).toBeVisible();
  await codeInput.click();
  await page.keyboard.type('ab12');
  await expect(codeInput).toHaveValue('AB12-');
  await page.keyboard.type('34');
  await expect(codeInput).toHaveValue('AB12-34');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(codeInput).toHaveValue('AB12');

  expect(errors).toEqual([]);
});

test('recipe listing preview media keeps a fixed aspect ratio regardless of uploaded image shape', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');

  const samples = [
    { name: 'No Photo Toast', img: null },
    { name: 'Landscape Toast', img: { width: 1200, height: 675, color: '#e46a1a' } },
    { name: 'Square Toast', img: { width: 1200, height: 1200, color: '#c43b29' } },
    { name: 'Portrait Toast', img: { width: 800, height: 1200, color: '#3f5d22' } },
  ];

  for (const sample of samples) {
    await page.getByRole('button', { name: 'New Recipe' }).first().click();
    await page.getByLabel('Recipe Name').fill(sample.name);
    await page.getByLabel('Yield').fill('2 servings');
    await page.locator('textarea[name="step-1-ingredients"]').fill('2 slices bread');
    await page.locator('textarea[name="step-1-procedure"]').fill('Toast for 5 minutes.');

    if (sample.img) {
      const pngBytes = await page.evaluate(async ({ width, height, color }) => {
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, width, height);
        const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
        return Array.from(new Uint8Array(await blob!.arrayBuffer()));
      }, sample.img);

      await page.locator('.photo-panel input[type="file"]').first().setInputFiles({
        name: `${sample.name.toLowerCase().replace(/\s+/g, '-')}.png`,
        mimeType: 'image/png',
        buffer: Buffer.from(pngBytes),
      });
      await expect(page.locator('.photo-preview-img')).toBeVisible();
    }

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('tab', { name: 'Cook' })).toBeVisible();
    await page.getByRole('link', { name: 'Recipes', exact: true }).click();
  }

  // Every card must match height across square, portrait, landscape, and fallback art
  for (const vp of [
    { width: 1280, height: 900, expectRatio: 1.6 },
    { width: 700, height: 900, expectRatio: null },
    { width: 530, height: 900, expectRatio: null },
    { width: 375, height: 812, expectRatio: 1.6 },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const metrics = await page.locator('article.card').evaluateAll((cards) =>
      cards.map((card) => {
        const cardRect = card.getBoundingClientRect();
        const mediaRect = card.querySelector('.card-media')!.getBoundingClientRect();
        const img = card.querySelector('.card-media img');
        const imgRect = img?.getBoundingClientRect() ?? null;
        return {
          cardH: cardRect.height,
          mediaW: mediaRect.width,
          mediaH: mediaRect.height,
          imgW: imgRect?.width ?? null,
          imgH: imgRect?.height ?? null,
          objectFit: img ? getComputedStyle(img).objectFit : null,
        };
      }),
    );

    expect(metrics).toHaveLength(samples.length);
    const baseline = metrics[0];
    for (const m of metrics) {
      expect(Math.abs(m.cardH - baseline.cardH)).toBeLessThanOrEqual(1);
      expect(Math.abs(m.mediaH - baseline.mediaH)).toBeLessThanOrEqual(1);
      if (vp.expectRatio !== null) {
        expect(Math.abs(m.mediaW / m.mediaH - vp.expectRatio)).toBeLessThanOrEqual(0.05);
      }
      if (m.imgW !== null && m.imgH !== null) {
        expect(m.objectFit).toBe('cover');
        expect(Math.abs(m.imgW - m.mediaW)).toBeLessThanOrEqual(2);
        expect(Math.abs(m.imgH - m.mediaH)).toBeLessThanOrEqual(2);
      }
    }
  }

  // Clicking the preview image still triggers the stretched card link
  await page.setViewportSize({ width: 1280, height: 900 });
  const squareCard = page.locator('article.card', { hasText: 'Square Toast' });
  const mediaBox = await squareCard.locator('.card-media').boundingBox();
  expect(mediaBox).not.toBeNull();
  await page.mouse.click(
    mediaBox!.x + mediaBox!.width / 2,
    mediaBox!.y + mediaBox!.height / 2,
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Square Toast' })).toBeVisible();

  expect(errors).toEqual([]);
});
