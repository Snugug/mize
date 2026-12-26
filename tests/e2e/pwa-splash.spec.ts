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
