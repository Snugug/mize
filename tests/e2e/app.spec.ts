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

test('adaptive mobile nav keeps full wordmark & icons inline until overflow, then opens right-side dialog flyout with icon-only footer', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);

  const compactMetrics = await page.evaluate(() => {
    const header = document.querySelector('.spine-rail')!;
    const brand = header.querySelector('.spine-core .brand')!;
    const probe = header.querySelector('.fit-probe')!;
    const trigger = header.querySelector('.menu-trigger')!;
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      brandFontSize: getComputedStyle(brand).fontSize,
      isCompact: header.classList.contains('is-compact'),
      neededWidth: Math.ceil(probe.getBoundingClientRect().width),
      triggerHeight: trigger.getBoundingClientRect().height,
    };
  });
  expect(compactMetrics.overflow).toBeLessThanOrEqual(1);
  expect(compactMetrics.brandFontSize).toBe('40px');
  expect(compactMetrics.isCompact).toBe(true);
  expect(compactMetrics.triggerHeight).toBeGreaterThanOrEqual(44);

  // Open right-side <dialog> flyout
  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawer = page.locator('#mobile-nav-drawer');
  await expect(drawer).toBeVisible();
  await page.waitForFunction(
    () => document.querySelector('.menu-trigger')?.getAttribute('aria-expanded') === 'true',
  );

  const flyoutMetrics = await page.evaluate(() => {
    const dlg = document.getElementById('mobile-nav-drawer') as HTMLDialogElement;
    const sheet = dlg.querySelector('.drawer-sheet')!.getBoundingClientRect();
    const links = [...dlg.querySelectorAll('.drawer-link')].map((el) => ({
      text: el.textContent?.trim(),
      iconW: el.querySelector('.icon')!.getBoundingClientRect().width,
    }));
    const footer = dlg.querySelector('.drawer-footer')!.getBoundingClientRect();
    const footerBtns = [...dlg.querySelectorAll('.drawer-footer button')].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        label: el.getAttribute('aria-label'),
        text: el.textContent?.trim(),
        top: r.top,
        left: r.left,
        right: r.right,
        height: Math.round(r.height),
      };
    });
    return {
      open: dlg.open,
      sheetRight: Math.round(sheet.right),
      viewportWidth: window.innerWidth,
      links,
      footer: { left: footer.left, right: footer.right },
      footerBtns,
      activeLabel: document.activeElement?.getAttribute('aria-label'),
    };
  });
  expect(flyoutMetrics.open).toBe(true);
  expect(flyoutMetrics.sheetRight).toBe(393);
  expect(flyoutMetrics.activeLabel).toBe('Close menu');
  expect(flyoutMetrics.links.map((l) => l.text)).toEqual(['Recipes', 'Meals', 'Groceries']);
  for (const link of flyoutMetrics.links) {
    expect(link.iconW).toBeGreaterThanOrEqual(18);
  }
  // Icon-only buttons centered horizontally with equal spacing on either side and in between
  expect(flyoutMetrics.footerBtns.length).toBeGreaterThanOrEqual(1);
  for (const btn of flyoutMetrics.footerBtns) {
    expect(btn.text).toBe('');
    expect(btn.height).toBeGreaterThanOrEqual(44);
  }
  if (flyoutMetrics.footerBtns.length === 2) {
    const [first, second] = flyoutMetrics.footerBtns;
    expect(Math.abs(first.top - second.top)).toBeLessThanOrEqual(1);
    const leftGap = first.left - flyoutMetrics.footer.left;
    const betweenGap = second.left - first.right;
    const rightGap = flyoutMetrics.footer.right - second.right;
    expect(leftGap).toBeGreaterThan(0);
    expect(Math.abs(leftGap - betweenGap)).toBeLessThanOrEqual(1);
    expect(Math.abs(rightGap - betweenGap)).toBeLessThanOrEqual(1);
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(1);
  } else {
    const [only] = flyoutMetrics.footerBtns;
    const leftGap = only.left - flyoutMetrics.footer.left;
    const rightGap = flyoutMetrics.footer.right - only.right;
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(1);
  }

  // Navigate via flyout link and verify it closes
  await drawer.getByRole('link', { name: 'Groceries' }).click();
  await expect(page.getByRole('heading', { name: 'Groceries' })).toBeVisible();
  await page.waitForFunction(
    () => !(document.getElementById('mobile-nav-drawer') as HTMLDialogElement).open,
  );

  // Open again and dismiss with Escape
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.waitForFunction(
    () => document.querySelector('.menu-trigger')?.getAttribute('aria-expanded') === 'true',
  );
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => !(document.getElementById('mobile-nav-drawer') as HTMLDialogElement).open,
  );

  // Open again, trigger Sync icon from bottom footer, verify drawer closes and Sync dialog opens
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.waitForFunction(
    () => document.querySelector('.menu-trigger')?.getAttribute('aria-expanded') === 'true',
  );
  await drawer.getByRole('button', { name: 'Sync & Backup' }).click();
  const syncDialog = page.locator('dialog[open]');
  await expect(syncDialog).toBeVisible();
  await expect(syncDialog.locator('#sync-code-input')).toBeVisible();
  await expect(syncDialog.getByRole('tab', { name: 'Drive' })).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (document.getElementById('mobile-nav-drawer') as HTMLDialogElement).open,
    ),
  ).toBe(false);

  // Exporting the cookbook via Web Share passes files-only payload (no title/text/url)
  await page.evaluate(() => {
    (window as unknown as { __exported: unknown }).__exported = null;
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data: ShareData) => Boolean(data.files && data.files.length > 0),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        const file = data.files?.[0];
        (window as unknown as { __exported: unknown }).__exported = {
          keys: Object.keys(data),
          fileCount: data.files?.length ?? 0,
          name: file?.name ?? '',
          text: file ? await file.text() : '',
        };
      },
    });
  });
  await syncDialog.getByRole('tab', { name: 'File' }).click();
  await syncDialog.getByRole('button', { name: /Export/ }).click();
  await page.waitForFunction(
    () => (window as unknown as { __exported: unknown }).__exported !== null,
  );
  const exported = await page.evaluate(
    () =>
      (window as unknown as {
        __exported: { keys: string[]; fileCount: number; name: string; text: string };
      }).__exported,
  );
  expect(exported.keys).toEqual(['files']);
  expect(exported.fileCount).toBe(1);
  expect(exported.name).toMatch(/^mize-cookbook-\d{4}-\d{2}-\d{2}\.recipebook$/);
  expect(() => JSON.parse(exported.text)).not.toThrow();

  // Verify the backup importer omits accept (so iOS Files never greys out .recipebook)
  // and cleanly re-imports the exported backup file.
  const backupInput = syncDialog.locator('.file-pane input[type="file"]');
  await expect(backupInput).not.toHaveAttribute('accept');
  const nodeBuffer = (
    globalThis as unknown as { Buffer: { from(s: string, enc: string): never } }
  ).Buffer;
  await backupInput.setInputFiles({
    name: exported.name,
    mimeType: '',
    buffer: nodeBuffer.from(exported.text, 'utf8'),
  });
  await expect(syncDialog.locator('.file-status')).toContainText(/Imported/i);

  await syncDialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // Swaps ONLY when items cannot sit neatly next to each other
  const needed = compactMetrics.neededWidth;
  await page.setViewportSize({ width: needed - 1, height: 852 });
  await page.waitForFunction(() =>
    document.querySelector('.spine-rail')!.classList.contains('is-compact'),
  );
  await page.setViewportSize({ width: needed, height: 852 });
  await page.waitForFunction(
    () => !document.querySelector('.spine-rail')!.classList.contains('is-compact'),
  );

  const inlineMetrics = await page.evaluate(() => {
    const core = document.querySelector('.spine-core')!;
    const coreRect = core.getBoundingClientRect();
    const brand = core.querySelector('.brand')!;
    const items = [...core.querySelectorAll('.nav-item')].map((el) => {
      const icon = el.querySelector('.icon')!.getBoundingClientRect();
      const label = el.querySelector('.nav-label')!.getBoundingClientRect();
      return {
        iconW: icon.width,
        iconY: icon.top + icon.height / 2 - coreRect.top,
        labelY: label.top + label.height / 2 - coreRect.top,
      };
    });
    return {
      brandFontSize: getComputedStyle(brand).fontSize,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      items,
    };
  });
  expect(inlineMetrics.brandFontSize).toBe('40px');
  expect(inlineMetrics.overflow).toBeLessThanOrEqual(1);
  for (const item of inlineMetrics.items) {
    expect(item.iconW).toBeGreaterThanOrEqual(18);
    expect(Math.abs(item.iconY - item.labelY)).toBeLessThanOrEqual(1.5);
  }

  expect(errors).toEqual([]);
});

test('/about and /privacy serve as static non-SPA HTML pages with SEO metadata alongside robots.txt and sitemap.xml', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Recipes', exact: true })).toBeVisible();

  // Clicking About Mize leaves the SPA and loads static about.html
  await page.getByRole('link', { name: 'About Mize' }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { level: 1, name: 'About Mize' })).toBeVisible();
  const aboutStatic = await page.evaluate(() => ({
    hasSpaRoot: Boolean(document.getElementById('app')),
    moduleScripts: document.querySelectorAll('script[type="module"]').length,
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
    hasJsonLd: document.querySelectorAll('script[type="application/ld+json"]').length,
  }));
  expect(aboutStatic.hasSpaRoot).toBe(false);
  expect(aboutStatic.moduleScripts).toBe(0);
  expect(aboutStatic.canonical).toBe('https://mize.place/about');
  expect(aboutStatic.hasJsonLd).toBeGreaterThanOrEqual(1);

  // Navigating to Privacy Policy loads static privacy.html
  await page.getByRole('link', { name: 'Privacy Policy' }).first().click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
  const privacyStatic = await page.evaluate(() => ({
    hasSpaRoot: Boolean(document.getElementById('app')),
    moduleScripts: document.querySelectorAll('script[type="module"]').length,
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
    hasJsonLd: document.querySelectorAll('script[type="application/ld+json"]').length,
  }));
  expect(privacyStatic.hasSpaRoot).toBe(false);
  expect(privacyStatic.moduleScripts).toBe(0);
  expect(privacyStatic.canonical).toBe('https://mize.place/privacy');
  expect(privacyStatic.hasJsonLd).toBeGreaterThanOrEqual(1);

  // robots.txt and sitemap.xml are served directly (not rewritten to SPA index.html)
  const robotsRes = await request.get('/robots.txt');
  expect(robotsRes.status()).toBe(200);
  const robotsBody = await robotsRes.text();
  expect(robotsBody).toContain('Sitemap: https://mize.place/sitemap.xml');

  const sitemapRes = await request.get('/sitemap.xml');
  expect(sitemapRes.status()).toBe(200);
  const sitemapBody = await sitemapRes.text();
  expect(sitemapBody).toContain('<loc>https://mize.place/about</loc>');
  expect(sitemapBody).toContain('<loc>https://mize.place/privacy</loc>');
});

test('mobile inputs stay >= 16px to prevent iOS focus zoom while preserving pinch-to-zoom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Recipes', exact: true })).toBeVisible();

  // Viewport meta must not disable pinch-to-zoom
  const viewportContent = await page.evaluate(
    () => document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
  );
  expect(viewportContent).toContain('width=device-width');
  expect(viewportContent).not.toMatch(/maximum-scale|user-scalable/i);

  const assertVisibleInputsAtLeast16px = async () => {
    const undersized = await page.evaluate(() => {
      const selector =
        'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]):not([type="color"]), select, textarea';
      const bad: Array<{ label: string; type: string; fontSize: number }> = [];
      for (const el of document.querySelectorAll<HTMLElement>(selector)) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const size = Number.parseFloat(getComputedStyle(el).fontSize);
        if (!Number.isFinite(size) || size < 16) {
          bad.push({
            label:
              el.getAttribute('aria-label') ||
              el.getAttribute('name') ||
              el.getAttribute('placeholder') ||
              el.tagName.toLowerCase(),
            type: el.getAttribute('type') || el.tagName.toLowerCase(),
            fontSize: size,
          });
        }
      }
      return bad;
    });
    expect(undersized).toEqual([]);
  };

  // Library search input
  await assertVisibleInputsAtLeast16px();

  // Recipe editor inputs & textareas (including split-save revision comment textarea)
  await page.getByRole('button', { name: 'New Recipe' }).first().click();
  await expect(page.getByLabel('Recipe name')).toBeVisible();
  await assertVisibleInputsAtLeast16px();

  await page.getByLabel('Recipe name').fill('iOS Scale Test Soup');
  await page.getByLabel('Yield').fill('4 servings');
  await page.locator('textarea[name="step-1-ingredients"]').fill('2 cups broth');
  await page.locator('textarea[name="step-1-procedure"]').fill('Simmer gently.');
  await page.getByRole('button', { name: /^Save/i }).first().click();

  // Recipe view: ScaleBar multiplier + target yield inputs & Add to Meal popover input
  const scaleInput = page.getByRole('spinbutton', { name: 'Scale multiplier' });
  await expect(scaleInput).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Target servings' })).toBeVisible();
  await assertVisibleInputsAtLeast16px();

  // Verify no horizontal overflow on recipe view at 390px
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'Meal', exact: true }).click();
  await expect(page.getByPlaceholder('New meal')).toBeVisible();
  await assertVisibleInputsAtLeast16px();
  await page.keyboard.press('Escape');

  // Edit view: verify SplitSaveButton change-note textarea is also >= 16px
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Recipe name')).toBeVisible();
  await page.getByLabel('Recipe name').fill('iOS Scale Test Soup v2');
  await page.getByRole('button', { name: 'Add change note' }).click();
  await expect(page.getByPlaceholder('What changed?')).toBeVisible();
  await assertVisibleInputsAtLeast16px();
});

