import { expect, test, type Page } from '@playwright/test';

async function readToolbarGeometry(page: Page) {
  return page.evaluate(() => {
    const bar = document.querySelector('.list-toolbar')!;
    const search = bar.querySelector('.search')!.getBoundingClientRect();
    const fav = bar.querySelector('.fav-chip')!.getBoundingClientRect();
    const selects = [...bar.querySelectorAll('.fs-btn')].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
    const dir = bar.querySelector('.dir-btn')!.getBoundingClientRect();
    const reset = bar.querySelector('.reset-btn')!.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    return {
      barH: Math.round(barRect.height),
      search: {
        x: Math.round(search.left),
        y: Math.round(search.top),
        w: Math.round(search.width),
        h: Math.round(search.height),
      },
      fav: {
        x: Math.round(fav.left),
        y: Math.round(fav.top),
        w: Math.round(fav.width),
        h: Math.round(fav.height),
      },
      selects,
      dir: {
        x: Math.round(dir.left),
        y: Math.round(dir.top),
        w: Math.round(dir.width),
        h: Math.round(dir.height),
      },
      reset: {
        x: Math.round(reset.left),
        y: Math.round(reset.top),
        w: Math.round(reset.width),
        h: Math.round(reset.height),
      },
    };
  });
}

async function seedRecipe(
  page: Page,
  opts: { name: string; difficulty?: 'easy' | 'medium' | 'hard'; rating?: number },
) {
  await page.getByRole('button', { name: 'New Recipe' }).first().click();
  await page.getByLabel('Recipe Name').fill(opts.name);
  if (opts.difficulty) {
    const label =
      opts.difficulty[0].toUpperCase() + opts.difficulty.slice(1);
    await page.locator('.diff-seg label', { hasText: label }).click();
  }
  await page.getByLabel('Ingredients').fill('1 cup water');
  await page.getByLabel('Procedure').fill('Boil.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: opts.name }),
  ).toBeVisible();
  if (opts.rating) {
    const slider = page.getByRole('slider', { name: `Rate ${opts.name}` });
    await slider.fill(String(opts.rating));
    await slider.dispatchEvent('input');
  }
  await page.getByRole('link', { name: 'Recipes', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Recipes' }),
  ).toBeVisible();
}

test('Recent sort ignores favorite toggles and all recipe filters cause 0px layout shift on desktop and mobile', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  await seedRecipe(page, { name: 'Alpha Easy Soup', difficulty: 'easy', rating: 3 });
  await seedRecipe(page, { name: 'Beta Medium Pasta', difficulty: 'medium', rating: 4 });
  await seedRecipe(page, { name: 'Gamma Hard Cake', difficulty: 'hard', rating: 5 });

  const cardTitles = () =>
    page
      .locator('.grid .card-title, .grid h2, .grid h3')
      .allTextContents()
      .then((list) => list.map((t) => t.trim()));

  // Recent order starts newest content edit first
  await expect.poll(cardTitles).toEqual([
    'Gamma Hard Cake',
    'Beta Medium Pasta',
    'Alpha Easy Soup',
  ]);

  // Favoriting & unfavoriting the oldest recipe does NOT reorder Recent sort
  await page
    .locator('.grid article')
    .filter({ hasText: 'Alpha Easy Soup' })
    .getByRole('button', { name: /Favorite/i })
    .click();
  await expect.poll(cardTitles).toEqual([
    'Gamma Hard Cake',
    'Beta Medium Pasta',
    'Alpha Easy Soup',
  ]);

  // Reloading keeps the exact same Recent order
  await page.reload();
  await expect.poll(cardTitles).toEqual([
    'Gamma Hard Cake',
    'Beta Medium Pasta',
    'Alpha Easy Soup',
  ]);

  // Measure toolbar geometry across ALL filters & sort options on desktop (1280px)
  const baseDesktop = await readToolbarGeometry(page);

  await page.locator('.fav-chip').click();
  expect(await readToolbarGeometry(page)).toEqual(baseDesktop);
  await page.mouse.move(0, 0);
  await expect(page.locator('.fav-chip')).toHaveCSS('background-color', 'rgb(250, 244, 232)');
  expect(
    await page.locator('.fav-chip').evaluate((el) => getComputedStyle(el, '::before').opacity),
  ).toBe('1');
  await page.locator('.fav-chip').click();
  expect(await readToolbarGeometry(page)).toEqual(baseDesktop);

  for (const diff of ['Easy', 'Medium', 'Hard', 'Any']) {
    await page.getByRole('button', { name: /^Difficulty/ }).click();
    await page.getByRole('option', { name: diff, exact: true }).click();
    expect(await readToolbarGeometry(page)).toEqual(baseDesktop);
    if (diff !== 'Any') {
      await page.mouse.move(0, 0);
      const diffBtn = page.getByRole('button', { name: /^Difficulty/ });
      await expect(diffBtn).toHaveCSS('background-color', 'rgb(250, 244, 232)');
      expect(
        await diffBtn.evaluate((el) => getComputedStyle(el, '::before').opacity),
      ).toBe('1');
    }
  }

  for (const rating of ['3+', '4+', '4.5+', 'Any']) {
    await page.getByRole('button', { name: /^Rating/ }).click();
    await page.getByRole('option', { name: rating, exact: true }).click();
    expect(await readToolbarGeometry(page)).toEqual(baseDesktop);
  }

  for (const sort of ['Name', 'Rating', 'Recent']) {
    await page.getByRole('button', { name: /^Sort/ }).click();
    await page.getByRole('option', { name: sort, exact: true }).click();
    expect(await readToolbarGeometry(page)).toEqual(baseDesktop);
  }

  await page.getByRole('button', { name: 'Toggle sort direction' }).click();
  expect(await readToolbarGeometry(page)).toEqual(baseDesktop);

  // Repeat at 390px mobile viewport
  await page.setViewportSize({ width: 390, height: 844 });
  const baseMobile = await readToolbarGeometry(page);

  await page.locator('.fav-chip').click();
  expect(await readToolbarGeometry(page)).toEqual(baseMobile);
  await page.getByRole('button', { name: 'Reset filters' }).click();
  expect(await readToolbarGeometry(page)).toEqual(baseMobile);

  for (const diff of ['Easy', 'Medium', 'Hard', 'Any']) {
    await page.getByRole('button', { name: /^Difficulty/ }).click();
    await page.getByRole('option', { name: diff, exact: true }).click();
    expect(await readToolbarGeometry(page)).toEqual(baseMobile);
  }

  for (const rating of ['3+', '4+', '4.5+', 'Any']) {
    await page.getByRole('button', { name: /^Rating/ }).click();
    await page.getByRole('option', { name: rating, exact: true }).click();
    expect(await readToolbarGeometry(page)).toEqual(baseMobile);
  }

  for (const sort of ['Name', 'Rating', 'Recent']) {
    await page.getByRole('button', { name: /^Sort/ }).click();
    await page.getByRole('option', { name: sort, exact: true }).click();
    expect(await readToolbarGeometry(page)).toEqual(baseMobile);
  }

  // Real content edit DOES move Alpha Easy Soup to the top of Recent
  await page.getByRole('link', { name: 'Alpha Easy Soup', exact: true }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Recipe Name').fill('Alpha Easy Soup Updated');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Alpha Easy Soup Updated' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.locator('#mobile-nav-drawer').getByRole('link', { name: 'Recipes', exact: true }).click();
  await expect.poll(cardTitles).toEqual([
    'Alpha Easy Soup Updated',
    'Gamma Hard Cake',
    'Beta Medium Pasta',
  ]);

  expect(errors).toEqual([]);
});
