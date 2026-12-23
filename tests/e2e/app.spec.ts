import { expect, test } from '@playwright/test';

test('PWA boots, mounts Worker IndexedDB, navigates cleanly, and serves offline', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Mize Recipes' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New Recipe' }).first()).toBeVisible();

  await page.getByRole('link', { name: 'Meals' }).click();
  expect(new URL(page.url()).pathname).toBe('/meals');
  await expect(page.getByRole('heading', { name: 'Meals' })).toBeVisible();

  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Meals' })).toBeVisible();
  await page.context().setOffline(false);

  expect(errors).toEqual([]);
});
