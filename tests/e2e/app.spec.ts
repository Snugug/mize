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

test('shows Cream + Terracotta update prompt as desktop pill and mobile docked strip without covering content', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.addInitScript(() => {
    const messages: unknown[] = [];
    (window as unknown as { __swMessages: unknown[] }).__swMessages = messages;
    const waiting = {
      state: 'installed',
      postMessage(msg: unknown) {
        messages.push(msg);
      },
    };
    const reg = {
      waiting,
      installing: null,
      update: () => Promise.resolve(),
      addEventListener() {},
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: {},
        register: () => Promise.resolve(reg),
        addEventListener() {},
        removeEventListener() {},
      },
    });
  });

  // Desktop: bottom-right tri-stripe pill on cream surface
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/');

  const prompt = page.getByRole('region', { name: 'App update' });
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('Update ready');

  const desktopMetrics = await page.evaluate(() => {
    const el = document.querySelector('.update-prompt')!;
    const stripe = document.querySelector('.update-stripe')!;
    const reload = document.querySelector('.update-reload')!;
    const r = el.getBoundingClientRect();
    return {
      bg: getComputedStyle(el).backgroundColor,
      stripeDisplay: getComputedStyle(stripe).display,
      reloadBg: getComputedStyle(reload).backgroundColor,
      bottomGap: Math.round(window.innerHeight - r.bottom),
      rightGap: Math.round(window.innerWidth - r.right),
    };
  });
  expect(desktopMetrics.bg).toBe('rgb(250, 244, 232)'); // --surface cream
  expect(desktopMetrics.stripeDisplay).toBe('grid');
  expect(desktopMetrics.reloadBg).toBe('rgb(166, 56, 6)'); // --accent terracotta
  expect(desktopMetrics.bottomGap).toBeGreaterThanOrEqual(16);
  expect(desktopMetrics.rightGap).toBeGreaterThanOrEqual(16);

  // Zero layout shift on Reload hover
  const reloadBtn = prompt.getByRole('button', { name: 'Reload' });
  const before = await reloadBtn.boundingBox();
  await reloadBtn.hover();
  const after = await reloadBtn.boundingBox();
  expect(Math.abs(after!.width - before!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after!.height - before!.height)).toBeLessThanOrEqual(0.5);

  // Mobile (375x812): docked cream strip flush below top bar, never overlapping Recipes heading
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileMetrics = await page.evaluate(() => {
    const header = document.querySelector('.spine-rail')!.getBoundingClientRect();
    const el = document.querySelector('.update-prompt')!;
    const r = el.getBoundingClientRect();
    const h1 = document.querySelector('h1')!.getBoundingClientRect();
    const stripe = document.querySelector('.update-stripe')!;
    return {
      bg: getComputedStyle(el).backgroundColor,
      stripeDisplay: getComputedStyle(stripe).display,
      headerBottom: header.bottom,
      promptTop: r.top,
      promptBottom: r.bottom,
      promptWidth: r.width,
      h1Top: h1.top,
    };
  });
  expect(mobileMetrics.bg).toBe('rgb(250, 244, 232)'); // --surface cream (no tan)
  expect(mobileMetrics.stripeDisplay).toBe('none');
  expect(Math.abs(mobileMetrics.promptTop - mobileMetrics.headerBottom)).toBeLessThanOrEqual(1);
  expect(mobileMetrics.promptWidth).toBe(375);
  expect(mobileMetrics.h1Top).toBeGreaterThanOrEqual(mobileMetrics.promptBottom + 8);

  // Reload posts SKIP_WAITING to the waiting service worker
  await reloadBtn.click();
  await expect(prompt).toBeHidden();
  const posted = await page.evaluate(
    () => (window as unknown as { __swMessages: unknown[] }).__swMessages,
  );
  expect(posted).toEqual([{ type: 'SKIP_WAITING' }]);

  expect(errors).toEqual([]);
});

test('Reload button on update prompt activates the waiting service worker and performs a full document reload', async ({
  context,
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  let swVersion = 1;
  await context.route('**/sw.js', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        'cache-control': 'no-cache',
      },
      body: `${body}\n// e2e-sw-version-${swVersion}\n`,
    });
  });

  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));

  // Reload once so the document is controlled by SW v1
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

  await page.evaluate(() => {
    (window as unknown as { __beforeUpdateReload?: boolean }).__beforeUpdateReload = true;
  });

  // Serve SW v2 and trigger an update check
  swVersion = 2;
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg?.update();
  });

  const prompt = page.getByRole('region', { name: 'App update' });
  await expect(prompt).toBeVisible();

  // Clicking Reload must activate v2 AND perform a full browser document reload (not SPA intercept)
  await Promise.all([
    page.waitForEvent('load'),
    prompt.getByRole('button', { name: 'Reload' }).click(),
  ]);

  const markerAfterReload = await page.evaluate(
    () => (window as unknown as { __beforeUpdateReload?: boolean }).__beforeUpdateReload,
  );
  expect(markerAfterReload).toBeUndefined();
  await expect(prompt).toBeHidden();
  expect(errors).toEqual([]);
});
