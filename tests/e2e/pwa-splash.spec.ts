import { expect, test } from '@playwright/test';

test('declares iOS startup images without fetching them or logging warnings in Chrome', async ({
  page,
  request,
}) => {
  const splashRequests: string[] = [];
  const consoleIssues: string[] = [];

  page.on('request', (req) => {
    if (req.url().includes('/splash/')) splashRequests.push(req.url());
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      consoleIssues.push(`${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => consoleIssues.push(`pageerror: ${err.message}`));

  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Recipes', exact: true }),
  ).toBeVisible();

  const linkCount = await page
    .locator('link[rel="apple-touch-startup-image"]')
    .count();
  expect(linkCount).toBe(36);
  expect(splashRequests).toEqual([]);
  expect(consoleIssues).toEqual([]);

  const res = await request.get('/splash/apple-splash-1206x2622.png');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('image/png');
});

test('installed PWA persists last-known route and restores it on root relaunch without affecting browser tabs', async ({
  browser,
}) => {
  const installedCtx = await browser.newContext();
  await installedCtx.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', {
      configurable: true,
      get: () => true,
    });
  });
  const pwaPage = await installedCtx.newPage();

  await pwaPage.goto('/');
  await expect(pwaPage.getByRole('heading', { name: 'Recipes', exact: true })).toBeVisible();

  await pwaPage.getByRole('link', { name: 'Groceries' }).click();
  await expect(pwaPage).toHaveURL(/\/grocery$/);
  await expect(pwaPage.getByRole('heading', { name: 'Groceries', exact: true })).toBeVisible();

  // Simulate iOS/PWA cold restart landing at start_url '/'
  await pwaPage.goto('/');
  await expect(pwaPage).toHaveURL(/\/grocery$/);
  await expect(pwaPage.getByRole('heading', { name: 'Groceries', exact: true })).toBeVisible();

  // Deep links win over the saved route and become the new last-known location
  await pwaPage.goto('/meals');
  await expect(pwaPage).toHaveURL(/\/meals$/);
  await pwaPage.goto('/');
  await expect(pwaPage).toHaveURL(/\/meals$/);

  // Navigating intentionally back to Recipes ('/') updates saved location so root relaunch stays on '/'
  await pwaPage.getByRole('link', { name: 'Recipes' }).first().click();
  await expect(pwaPage).toHaveURL(/\/$/);
  await pwaPage.goto('/');
  await expect(pwaPage).toHaveURL(/\/$/);
  await expect(pwaPage.getByRole('heading', { name: 'Recipes', exact: true })).toBeVisible();

  await installedCtx.close();

  // Regular browser tab never restores a stored PWA route when opening '/'
  const tabCtx = await browser.newContext();
  const tabPage = await tabCtx.newPage();
  await tabPage.goto('/');
  await tabPage.evaluate(() => {
    localStorage.setItem('mize:last-location', '/grocery');
  });
  await tabPage.goto('/');
  await expect(tabPage).toHaveURL(/\/$/);
  await expect(tabPage.getByRole('heading', { name: 'Recipes', exact: true })).toBeVisible();
  await tabCtx.close();
});
