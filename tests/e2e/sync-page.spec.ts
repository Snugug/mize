import { expect, test, type Page } from '@playwright/test';

interface MockDriveState {
  email: string;
  permissionId: string;
  failNextWith401: boolean;
  files: Map<
    string,
    {
      id: string;
      name: string;
      mimeType: string;
      createdTime: string;
      modifiedTime: string;
      headRevisionId: string;
      body: Buffer;
    }
  >;
  nextId: number;
  nextRev: number;
  uploads: number;
}

const MOCK_GIS_SCRIPT = `
(() => {
  let savedCb = null;
  window.__gisRequests = [];
  window.google = {
    accounts: {
      oauth2: {
        initTokenClient(cfg) {
          savedCb = cfg.callback;
          return {
            requestAccessToken(opts) {
              window.__gisRequests.push(opts);
              queueMicrotask(() => {
                savedCb?.({
                  access_token: 'mock-access-token',
                  expires_in: 3600,
                  scope: 'https://www.googleapis.com/auth/drive.appdata',
                });
              });
            },
          };
        },
        hasGrantedAllScopes(res, scope) {
          return (res.scope ?? '').split(/\\s+/).includes(scope);
        },
      },
    },
  };
})();
`;

function createMockDriveState(): MockDriveState {
  return {
    email: 'chef@example.com',
    permissionId: 'perm-chef-1',
    failNextWith401: false,
    files: new Map(),
    nextId: 1,
    nextRev: 1,
    uploads: 0,
  };
}

async function installGisAndDriveMocks(
  page: Page,
  drive: MockDriveState,
  options?: { holdSignalingMs?: number },
): Promise<{ externalHosts: string[] }> {
  const externalHosts: string[] = [];
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, X-Upload-Content-Type, X-Upload-Content-Length',
    'Access-Control-Expose-Headers': 'Location, Content-Type, Retry-After',
  };

  await page.route(/^https:\/\//, async (route) => {
    const url = new URL(route.request().url());
    externalHosts.push(url.hostname);

    if (url.hostname === 'accounts.google.com') {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        headers: corsHeaders,
        body: MOCK_GIS_SCRIPT,
      });
      return;
    }

    if (url.hostname !== 'www.googleapis.com') {
      if (options?.holdSignalingMs && !url.hostname.includes('typekit')) {
        await new Promise((r) => setTimeout(r, options.holdSignalingMs));
      }
      await route.abort().catch(() => {});
      return;
    }

    const method = route.request().method();
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders, body: '' });
      return;
    }

    if (drive.failNextWith401) {
      drive.failNextWith401 = false;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        headers: corsHeaders,
        body: '{}',
      });
      return;
    }

    const path = url.pathname;
    if (path.endsWith('/about')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({
          user: {
            emailAddress: drive.email,
            permissionId: drive.permissionId,
          },
        }),
      });
      return;
    }

    if (path === '/drive/v3/files' && method === 'GET') {
      const list = [...drive.files.values()].map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        createdTime: f.createdTime,
        modifiedTime: f.modifiedTime,
        headRevisionId: f.headRevisionId,
        size: String(f.body.byteLength),
      }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ files: list }),
      });
      return;
    }

    if (path === '/upload/drive/v3/files' && method === 'POST') {
      const rawBuf = route.request().postDataBuffer() ?? Buffer.from('');
      const ct = route.request().headers()['content-type'] ?? '';
      const boundaryMatch = ct.match(/boundary=([^\s;]+)/);
      let name = 'cookbook.json';
      let mimeType = 'application/json';
      let body = rawBuf;
      if (boundaryMatch) {
        const boundary = `--${boundaryMatch[1]}`;
        const rawStr = rawBuf.toString('utf8');
        const parts = rawStr.split(boundary);
        if (parts[1]) {
          const metaJson = parts[1].split('\r\n\r\n')[1]?.trim();
          if (metaJson) {
            const meta = JSON.parse(metaJson) as {
              name?: string;
              mimeType?: string;
            };
            if (meta.name) name = meta.name;
            if (meta.mimeType) mimeType = meta.mimeType;
          }
        }
        if (parts[2]) {
          const contentPart = parts[2]
            .split('\r\n\r\n')
            .slice(1)
            .join('\r\n\r\n');
          body = Buffer.from(contentPart.replace(/\r\n$/, ''), 'utf8');
        }
      }
      const id = `file-${drive.nextId++}`;
      const rev = `rev-${drive.nextRev++}`;
      const nowIso = new Date().toISOString();
      drive.files.set(id, {
        id,
        name,
        mimeType,
        createdTime: nowIso,
        modifiedTime: nowIso,
        headRevisionId: rev,
        body,
      });
      drive.uploads += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({
          id,
          name,
          mimeType,
          createdTime: nowIso,
          modifiedTime: nowIso,
          headRevisionId: rev,
          size: String(body.byteLength),
        }),
      });
      return;
    }

    const fileMatch = path.match(/^\/(?:upload\/)?drive\/v3\/files\/([^/]+)$/);
    if (fileMatch) {
      const id = decodeURIComponent(fileMatch[1]);
      const existing = drive.files.get(id);
      if (!existing) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          headers: corsHeaders,
          body: '{}',
        });
        return;
      }
      if (method === 'GET' && url.searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          contentType: existing.mimeType,
          headers: corsHeaders,
          body: existing.body,
        });
        return;
      }
      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            id: existing.id,
            name: existing.name,
            mimeType: existing.mimeType,
            createdTime: existing.createdTime,
            modifiedTime: existing.modifiedTime,
            headRevisionId: existing.headRevisionId,
            size: String(existing.body.byteLength),
          }),
        });
        return;
      }
      if (method === 'PATCH') {
        existing.body = route.request().postDataBuffer() ?? Buffer.from('');
        existing.headRevisionId = `rev-${drive.nextRev++}`;
        existing.modifiedTime = new Date().toISOString();
        drive.uploads += 1;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            id: existing.id,
            name: existing.name,
            mimeType: existing.mimeType,
            createdTime: existing.createdTime,
            modifiedTime: existing.modifiedTime,
            headRevisionId: existing.headRevisionId,
            size: String(existing.body.byteLength),
          }),
        });
        return;
      }
      if (method === 'DELETE') {
        drive.files.delete(id);
        await route.fulfill({ status: 204, headers: corsHeaders, body: '' });
        return;
      }
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      headers: corsHeaders,
      body: '{}',
    });
  });

  return { externalHosts };
}

async function readDriveGeometry(page: Page) {
  return page.evaluate(() => {
    const dlg = document.querySelector('dialog[open]')!;
    const account = dlg.querySelector('.drive-account')!.getBoundingClientRect();
    const status = dlg.querySelector('.drive-status')!.getBoundingClientRect();
    const btn = dlg.querySelector('.drive-primary-btn')!.getBoundingClientRect();
    const foot = dlg.querySelector('.modal-footer')!.getBoundingClientRect();
    const box = dlg.getBoundingClientRect();
    return {
      dlgH: Math.round(box.height),
      accountY: Math.round(account.top),
      statusY: Math.round(status.top),
      btnX: Math.round(btn.left),
      btnY: Math.round(btn.top),
      btnW: Math.round(btn.width),
      btnH: Math.round(btn.height),
      footY: Math.round(foot.top),
      footH: Math.round(foot.height),
    };
  });
}

test('SyncDialog tabbed modal: Google Drive lifecycle, 0px layout shift across all states, lazy GIS, debounced auto-sync, and mobile nav badges', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const drive = createMockDriveState();
  const { externalHosts } = await installGisAndDriveMocks(page, drive);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible();

  // Empty cookbook button opens Sync modal cleanly
  await expect(
    page.locator('main').getByRole('button', { name: 'Sync & Backup' }),
  ).toBeVisible();

  // Zero Google or Metered traffic on / before opening Sync modal
  expect(
    externalHosts.filter((h) => h.includes('google') || h.includes('metered')),
  ).toEqual([]);

  // Seed one recipe via UI
  await page.getByRole('button', { name: 'New Recipe' }).first().click();
  await page.getByLabel('Recipe Name').fill('Drive Garlic Pasta');
  await page.getByLabel('Ingredients').fill('1 lb spaghetti');
  await page.getByLabel('Procedure').fill('Boil 10 min.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Drive Garlic Pasta' }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/recipe\/[0-9a-f-]+$/);

  // Open Sync & Backup modal from nav button -> stays on current recipe URL, opens on Device tab (1st), no redundant footer
  const recipeUrl = page.url();
  await page.getByRole('button', { name: 'Sync & Backup' }).click();
  const dlg = page.locator('dialog[open]');
  await expect(dlg).toBeVisible();
  expect(page.url()).toBe(recipeUrl);
  await expect(dlg.locator('.modal-footer')).toHaveCount(0);
  const tabLabels = await dlg.getByRole('tab').allTextContents();
  expect(tabLabels.map((t) => t.trim())).toEqual(['Device', 'Drive', 'File']);
  await expect(dlg.getByRole('tab', { name: 'Device' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(externalHosts.filter((h) => h === 'accounts.google.com')).toEqual([]);

  // Switch to Drive (2nd tab) -> GIS script loads lazily on Drive tab only
  await dlg.getByRole('tab', { name: 'Drive' }).click();
  await expect(
    dlg.getByRole('button', { name: 'Connect Google Drive' }),
  ).not.toHaveAttribute('aria-disabled', 'true');
  expect(
    externalHosts.filter((h) => h === 'accounts.google.com').length,
  ).toBeGreaterThanOrEqual(1);

  // Measure exact geometry in Disconnected state
  const geomDisconnected = await readDriveGeometry(page);

  // Connect Google Drive -> verify ZERO layout shift across every element
  await dlg.getByRole('button', { name: 'Connect Google Drive' }).click();
  await expect(dlg.locator('.drive-account')).toHaveText('chef@example.com');
  await expect(dlg.getByText(/Synced just now/)).toBeVisible();
  expect(drive.uploads).toBe(1);

  const geomConnected = await readDriveGeometry(page);
  expect(geomConnected).toEqual(geomDisconnected);

  // Close modal, edit recipe -> triggers 4s debounced auto-sync automatically
  await dlg.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByRole('link', { name: 'Recipes', exact: true }).click();
  await page.getByRole('button', { name: /Favorite/i }).first().click();
  await expect.poll(() => drive.uploads, { timeout: 8000 }).toBe(2);

  // Re-open Sync modal, switch to Drive, inject 401 expiry -> verify 0px shift + attention dots
  await page.getByRole('button', { name: 'Sync & Backup' }).click();
  await expect(dlg).toBeVisible();
  await dlg.getByRole('tab', { name: 'Drive' }).click();
  drive.failNextWith401 = true;
  await dlg.getByRole('button', { name: 'Sync now with Google Drive' }).click();
  await expect(
    dlg.getByRole('button', { name: 'Reconnect Google Drive' }),
  ).toBeVisible();
  await expect(dlg.getByText('Session expired', { exact: true })).toBeVisible();
  const geomExpired = await readDriveGeometry(page);
  expect(geomExpired).toEqual(geomDisconnected);

  // Close modal -> Drive reconnect toast appears (no disconnected nav dot), and clicking Reconnect on it syncs directly
  await dlg.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.status-dot-attention')).toHaveCount(0);
  const driveToast = page.getByRole('region', { name: 'Google Drive' });
  await expect(driveToast).toBeVisible();
  await expect(driveToast).toContainText('Drive session expired');

  // Verify toast works as mobile docked strip at 390px and clicking Reconnect directly reconnects & clears toast
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(driveToast).toBeVisible();
  await driveToast.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await expect(driveToast).toBeHidden();

  // Trigger another 401 expiry inside modal on 390px mobile to verify 0px shift across Reconnect -> Inline Disconnect Confirm -> Cancel -> Disconnect
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('.menu-trigger')?.getAttribute('aria-expanded') ===
      'true',
  );
  await page
    .locator('#mobile-nav-drawer')
    .getByRole('button', { name: /Sync & Backup/ })
    .click();
  await expect(dlg).toBeVisible();
  await dlg.getByRole('tab', { name: 'Drive' }).click();
  drive.failNextWith401 = true;
  await dlg.getByRole('button', { name: 'Sync now with Google Drive' }).click();
  await expect(
    dlg.getByRole('button', { name: 'Reconnect Google Drive' }),
  ).toBeVisible();

  // Verify 0px layout shift on 390px mobile across Reconnect -> Inline Disconnect Confirm -> Cancel -> Disconnect
  const geomMobileExpired = await readDriveGeometry(page);
  await dlg.getByRole('button', { name: 'Reconnect Google Drive' }).click();
  await expect(dlg.getByText(/Synced just now/)).toBeVisible();
  expect(await readDriveGeometry(page)).toEqual(geomMobileExpired);

  // Modal disconnect confirmation preserves 0px shift on Drive pane and focuses Cancel first
  await dlg.getByRole('button', { name: 'Disconnect' }).click();
  const disconnectDlg = page.getByRole('dialog', { name: 'Disconnect Google Drive' });
  await expect(disconnectDlg).toBeVisible();
  await expect(disconnectDlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await readDriveGeometry(page)).toEqual(geomMobileExpired);

  await disconnectDlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(disconnectDlg).toBeHidden();
  expect(await readDriveGeometry(page)).toEqual(geomMobileExpired);

  // Confirm disconnect -> returns to Connect Google Drive with 0px shift
  await dlg.getByRole('button', { name: 'Disconnect' }).click();
  await disconnectDlg.getByRole('button', { name: 'Disconnect' }).click();
  const connectBtn = dlg.getByRole('button', { name: 'Connect Google Drive' });
  await expect(connectBtn).toBeVisible();
  await expect(connectBtn).toBeFocused();
  expect(await readDriveGeometry(page)).toEqual(geomMobileExpired);

  // Keyboard arrow navigation between rail tabs (Device -> Drive -> File) + File Backup invalid file toast
  const driveTab = dlg.getByRole('tab', { name: 'Drive' });
  await driveTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(dlg.getByRole('tab', { name: 'File' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  const fileInput = dlg.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: 'broken.recipebook',
    mimeType: 'application/json',
    buffer: Buffer.from('{not valid'),
  });
  await expect(dlg.getByText('Invalid backup or recipe file.')).toBeVisible();

  // Offline disables Connect cleanly
  await dlg.getByRole('tab', { name: 'Drive' }).click();
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(connectBtn).toHaveAttribute('aria-disabled', 'true');
  await page.context().setOffline(false);

  expect(errors).toEqual([]);
});

test('/sync/:code deep link opens SyncDialog directly on Device tab and clears URL on Close', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const drive = createMockDriveState();
  await installGisAndDriveMocks(page, drive, { holdSignalingMs: 3000 });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sync/AB12CD34');

  const dlg = page.locator('dialog[open]');
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('tab', { name: 'Device' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await dlg.getByRole('button', { name: 'Close' }).first().click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);

  expect(errors).toEqual([]);
});

test('stacks Update ready and Drive session expired toasts cleanly on desktop and mobile without overlapping content', async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const drive = createMockDriveState();
  await installGisAndDriveMocks(page, drive);

  await page.addInitScript(() => {
    const waiting = { state: 'installed', postMessage() {} };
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
    localStorage.setItem(
      'mize.gdrive.meta.v1',
      JSON.stringify({
        linked: true,
        email: 'chef@example.com',
        lastSyncedAt: Date.now() - 4_000_000,
        localDirty: true,
        mutationSeq: 2,
        pendingPhotoSync: false,
      }),
    );
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const updateToast = page.getByRole('region', { name: 'App update' });
  const driveToast = page.getByRole('region', { name: 'Google Drive' });
  await expect(updateToast).toBeVisible();
  await expect(driveToast).toBeVisible();

  const desktopBoxes = await Promise.all([
    updateToast.boundingBox(),
    driveToast.boundingBox(),
  ]);
  expect(desktopBoxes[0]!.y + desktopBoxes[0]!.height).toBeLessThan(
    desktopBoxes[1]!.y,
  );

  // Mobile 375px (fine pointer): compact visual buttons, both full-width strips stacked above H1
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileMetrics = await page.evaluate(() => {
    const header = document.querySelector('.spine-rail')!.getBoundingClientRect();
    const toasts = [...document.querySelectorAll('.update-prompt')].map((el) =>
      el.getBoundingClientRect(),
    );
    const fineBtnH = Math.round(
      document.querySelector('.update-reload')!.getBoundingClientRect().height,
    );
    const h1 = document.querySelector('h1')!.getBoundingClientRect();
    return {
      headerBottom: Math.round(header.bottom),
      firstTop: Math.round(toasts[0].top),
      firstBottom: Math.round(toasts[0].bottom),
      secondTop: Math.round(toasts[1].top),
      secondBottom: Math.round(toasts[1].bottom),
      firstWidth: Math.round(toasts[0].width),
      secondWidth: Math.round(toasts[1].width),
      fineBtnH,
      h1Top: Math.round(h1.top),
    };
  });
  expect(Math.abs(mobileMetrics.firstTop - mobileMetrics.headerBottom)).toBeLessThanOrEqual(1);
  expect(Math.abs(mobileMetrics.secondTop - mobileMetrics.firstBottom)).toBeLessThanOrEqual(1);
  expect(mobileMetrics.firstWidth).toBe(375);
  expect(mobileMetrics.secondWidth).toBe(375);
  expect(mobileMetrics.fineBtnH).toBeLessThanOrEqual(34);
  expect(mobileMetrics.h1Top).toBeGreaterThanOrEqual(mobileMetrics.secondBottom + 8);

  // Dismissing one keeps the other visible
  await updateToast.getByRole('button', { name: 'Dismiss update notification' }).click();
  await expect(updateToast).toBeHidden();
  await expect(driveToast).toBeVisible();

  // Coarse pointer (iOS/touch): Reload, Reconnect, and Dismiss buttons adapt to >= 44px visually and clear H1
  const touchCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const touchPage = await touchCtx.newPage();
  const touchDrive = createMockDriveState();
  await installGisAndDriveMocks(touchPage, touchDrive);
  await touchPage.addInitScript(() => {
    const waiting = { state: 'installed', postMessage() {} };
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
    localStorage.setItem(
      'mize.gdrive.meta.v1',
      JSON.stringify({
        linked: true,
        email: 'chef@example.com',
        lastSyncedAt: Date.now() - 4_000_000,
        localDirty: true,
        mutationSeq: 2,
        pendingPhotoSync: false,
      }),
    );
  });
  await touchPage.goto('/');
  await expect(touchPage.getByRole('region', { name: 'App update' })).toBeVisible();
  await expect(touchPage.getByRole('region', { name: 'Google Drive' })).toBeVisible();
  const coarseMetrics = await touchPage.evaluate(() => {
    const btns = [...document.querySelectorAll('.update-reload, .update-dismiss')].map(
      (el) => Math.round(el.getBoundingClientRect().height),
    );
    const toasts = [...document.querySelectorAll('.update-prompt')].map((el) =>
      el.getBoundingClientRect(),
    );
    const h1 = document.querySelector('h1')!.getBoundingClientRect();
    return {
      minBtnH: Math.min(...btns),
      secondBottom: Math.round(toasts[1].bottom),
      h1Top: Math.round(h1.top),
    };
  });
  expect(coarseMetrics.minBtnH).toBeGreaterThanOrEqual(44);
  expect(coarseMetrics.h1Top).toBeGreaterThanOrEqual(coarseMetrics.secondBottom + 8);
  await touchCtx.close();

  expect(errors).toEqual([]);
});

test('exports, imports, and syncs checked meal prep steps via .recipebook and Google Drive', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const drive = createMockDriveState();
  await installGisAndDriveMocks(page, drive);

  const MEAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const RECIPE_ID = '11111111-1111-4111-8111-111111111111';

  await page.goto('/meals');
  await page.waitForSelector('h1');

  // Seed a recipe and meal with two prep steps
  await page.evaluate(
    async ({ mealId, recipeId }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('mize-recipes');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(['recipes', 'meals'], 'readwrite');
      tx.objectStore('recipes').put({
        id: recipeId,
        updatedAt: Date.now(),
        name: 'Roast Chicken',
        source: 'Test',
        yield: { min: 4, unit: 'servings' },
        difficulty: 'easy',
        equipment: ['oven'],
        rating: 5,
        favorite: false,
        groups: [
          {
            id: 'g-brine',
            title: 'Season Bird',
            ingredients: [
              {
                id: 'ing-salt',
                raw: '2 tbsp kosher salt',
                amount: { min: 2 },
                unit: 'tbsp',
                name: 'kosher salt',
                canonicalKey: 'kosher salt',
                scalable: true,
              },
            ],
            procedure: 'Pat dry.\nRub generously with salt.',
            times: { active: { minMinutes: 10 } },
          },
          {
            id: 'g-roast',
            title: 'Roast Chicken',
            ingredients: [],
            procedure: 'Roast at 425°F for 50 minutes.',
            times: { inactive: { minMinutes: 50 } },
          },
        ],
      });
      tx.objectStore('meals').put({
        id: mealId,
        updatedAt: Date.now(),
        name: 'Sunday Roast',
        serveDate: '2026-11-26',
        serveTime: '18:00',
        items: [{ recipeId, scale: 1, addedAt: Date.now() }],
        checkedShopKeys: [],
      });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { mealId: MEAL_ID, recipeId: RECIPE_ID },
  );

  // Open meal Prep Plan and check off the first prep step
  await page.goto(`/meal/${MEAL_ID}?mode=plan`);
  const seasonCheckbox = page.getByRole('checkbox', {
    name: /Mark Roast Chicken — Season Bird complete/,
  });
  const roastCheckbox = page.getByRole('checkbox', {
    name: /Mark Roast Chicken — Roast Chicken complete/,
  });
  await expect(seasonCheckbox).toBeVisible();
  await seasonCheckbox.check();
  await expect(seasonCheckbox).toBeChecked();
  await expect(roastCheckbox).not.toBeChecked();

  // 1. Export .recipebook and verify it contains the checked prep session
  await page.getByRole('button', { name: 'Sync & Backup' }).click();
  const dlg = page.locator('dialog[open]');
  await expect(dlg).toBeVisible();
  await dlg.getByRole('tab', { name: 'File' }).click();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dlg.getByRole('button', { name: 'Export .recipebook backup' }).click(),
  ]);
  const downloadPath = await download.path();
  const fs = await import('node:fs/promises');
  const exportedText = await fs.readFile(downloadPath!, 'utf8');
  const exportedJson = JSON.parse(exportedText) as {
    sessions?: Array<{ key: string; checkedGroupIds: string[] }>;
  };
  expect(exportedJson.sessions).toHaveLength(1);
  expect(exportedJson.sessions?.[0].key).toBe(`meal:${MEAL_ID}:${RECIPE_ID}`);
  expect(exportedJson.sessions?.[0].checkedGroupIds).toEqual([
    'g-brine:0',
    'g-brine:1',
  ]);

  // 2. Connect Google Drive and confirm auto-sync uploads sessions to cookbook.json
  await dlg.getByRole('tab', { name: 'Drive' }).click();
  await dlg.getByRole('button', { name: 'Connect Google Drive' }).click();
  await expect(dlg.getByText(/Synced just now/)).toBeVisible();

  const catFile = [...drive.files.values()].find((f) => f.name === 'cookbook.json');
  expect(catFile).toBeDefined();
  const remoteBefore = JSON.parse(catFile!.body.toString('utf8')) as {
    sessions?: Array<{ key: string; checkedGroupIds: string[]; updatedAt: number }>;
  };
  expect(remoteBefore.sessions?.[0]?.checkedGroupIds).toEqual([
    'g-brine:0',
    'g-brine:1',
  ]);

  // Simulate another device checking off the second prep step remotely in Drive
  const remoteUpdated = JSON.parse(catFile!.body.toString('utf8')) as {
    sessions: Array<{ key: string; checkedGroupIds: string[]; updatedAt: number }>;
  };
  remoteUpdated.sessions[0].checkedGroupIds = [
    'g-brine:0',
    'g-brine:1',
    'g-roast:0',
  ];
  remoteUpdated.sessions[0].updatedAt += 10_000;
  catFile!.body = Buffer.from(JSON.stringify(remoteUpdated), 'utf8');
  catFile!.headRevisionId = `rev-${drive.nextRev++}`;

  await dlg.getByRole('button', { name: 'Sync now with Google Drive' }).click();
  await expect(dlg.getByRole('button', { name: 'Sync now with Google Drive' })).not.toHaveAttribute('aria-disabled', 'true');
  await expect(dlg.getByText(/Synced just now/)).toBeVisible();
  await dlg.getByRole('button', { name: 'Close' }).first().click();

  // Live Prep Plan UI immediately reflects the newly synced second checkmark without reload
  await expect(seasonCheckbox).toBeChecked();
  await expect(roastCheckbox).toBeChecked();

  // Toggling a prep step locally while connected triggers debounced auto-sync to Drive
  const uploadsBeforeToggle = drive.uploads;
  await roastCheckbox.uncheck();
  await expect(roastCheckbox).not.toBeChecked();
  await expect.poll(() => drive.uploads, { timeout: 5000 }).toBeGreaterThan(
    uploadsBeforeToggle,
  );
  const remoteAfterAutoSync = JSON.parse(catFile!.body.toString('utf8')) as {
    sessions?: Array<{ key: string; checkedGroupIds: string[] }>;
  };
  expect(remoteAfterAutoSync.sessions?.[0]?.checkedGroupIds).toEqual([
    'g-brine:0',
    'g-brine:1',
  ]);

  // 3. Disconnect Drive, wipe local sessions/meals/recipes, and import the exported .recipebook
  await page.evaluate(async () => {
    localStorage.clear();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('mize-recipes');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction(['recipes', 'meals', 'sessions', 'secrets'], 'readwrite');
    tx.objectStore('recipes').clear();
    tx.objectStore('meals').clear();
    tx.objectStore('sessions').clear();
    tx.objectStore('secrets').clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Sync & Backup' }).first().click();
  await expect(dlg).toBeVisible();
  await dlg.getByRole('tab', { name: 'File' }).click();
  await dlg.locator('input[type="file"]').setInputFiles({
    name: 'backup.recipebook',
    mimeType: 'application/json',
    buffer: Buffer.from(exportedText, 'utf8'),
  });
  await expect(dlg.getByText(/cook progress updated/)).toBeVisible();
  await dlg.getByRole('button', { name: 'Close' }).first().click();

  // Navigate back to the meal Prep Plan: first prep step checkmark is restored
  await page.goto(`/meal/${MEAL_ID}?mode=plan`);
  await expect(seasonCheckbox).toBeChecked();
  await expect(roastCheckbox).not.toBeChecked();

  expect(errors).toEqual([]);
});

test('SyncDialog Device tab fits QR code and connect form with bottom padding on small screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sync & Backup' }).first().click();

  const dlg = page.locator('dialog[open]');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.qr svg')).toBeVisible();
  await expect(dlg.locator('#sync-code-input')).toBeVisible();

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(viewport);
    const metrics = await page.evaluate(() => {
      const openDlg = document.querySelector('dialog[open]');
      const dlgBody = openDlg?.querySelector('.dlg-body');
      const scroll = openDlg?.querySelector('.modal-pane-scroll');
      const form = openDlg?.querySelector('.connect-form');
      return {
        dlgBodyOverflow: dlgBody ? dlgBody.scrollHeight - dlgBody.clientHeight : -1,
        scrollOverflow: scroll ? scroll.scrollHeight - scroll.clientHeight : -1,
        bottomGapPx:
          scroll && form
            ? Math.round(
                scroll.getBoundingClientRect().bottom -
                  form.getBoundingClientRect().bottom,
              )
            : -1,
      };
    });
    expect(metrics.dlgBodyOverflow).toBe(0);
    expect(metrics.scrollOverflow).toBe(0);
    expect(metrics.bottomGapPx).toBeGreaterThanOrEqual(12);
  }

  // On very short viewports where internal scroll is needed, bottom padding is still preserved
  await page.setViewportSize({ width: 580, height: 360 });
  const landscapeMetrics = await page.evaluate(() => {
    const openDlg = document.querySelector('dialog[open]');
    const dlgBody = openDlg?.querySelector('.dlg-body');
    const scroll = openDlg?.querySelector('.modal-pane-scroll');
    const form = openDlg?.querySelector('.connect-form');
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
    return {
      dlgBodyOverflow: dlgBody ? dlgBody.scrollHeight - dlgBody.clientHeight : -1,
      scrolledBottomGapPx:
        scroll && form
          ? Math.round(
              scroll.getBoundingClientRect().bottom -
                form.getBoundingClientRect().bottom,
            )
          : -1,
    };
  });
  expect(landscapeMetrics.dlgBodyOverflow).toBe(0);
  expect(landscapeMetrics.scrolledBottomGapPx).toBeGreaterThanOrEqual(12);
});

test('SyncDialog Drive tab: shared footer height matches ImportRecipeDialog and shared modal confirmation deletes hidden Drive backup while keeping local recipes', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const drive = createMockDriveState();
  await installGisAndDriveMocks(page, drive);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // Seed a local recipe and measure ImportRecipeDialog's .modal-footer height for parity check
  await page.getByRole('button', { name: 'New Recipe' }).first().click();
  await page.getByRole('button', { name: 'Import recipe' }).click();
  const importDlg = page.getByRole('dialog', { name: 'Import Recipe' });
  await expect(importDlg).toBeVisible();
  const importFootH = Math.round(
    (await importDlg.locator('.modal-footer').boundingBox())!.height,
  );
  await importDlg.getByRole('button', { name: 'Close' }).click();

  await page.getByLabel('Recipe Name').fill('Keep Local Soup');
  await page.getByLabel('Ingredients').fill('2 cups broth');
  await page.getByLabel('Procedure').fill('Simmer 10 min.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Keep Local Soup' }),
  ).toBeVisible();

  // Open Sync & Backup -> Drive tab -> Connect
  await page.getByRole('button', { name: 'Sync & Backup' }).click();
  const syncDlg = page.getByRole('dialog', { name: 'Sync & Backup' });
  await syncDlg.getByRole('tab', { name: 'Drive' }).click();
  const geomDisconnected = await readDriveGeometry(page);
  expect(geomDisconnected.footH).toBe(importFootH);

  await syncDlg.getByRole('button', { name: 'Connect Google Drive' }).click();
  await expect(syncDlg.getByText(/Synced just now/)).toBeVisible();
  expect(await readDriveGeometry(page)).toEqual(geomDisconnected);

  // Add an extra hidden photo file in Drive appDataFolder so we prove all hidden files get erased
  drive.files.set('file-photo-1', {
    id: 'file-photo-1',
    name: 'img-0123456789abcdef',
    mimeType: 'image/webp',
    createdTime: new Date().toISOString(),
    modifiedTime: new Date().toISOString(),
    headRevisionId: 'rev-img-1',
    body: Buffer.from('fake-webp'),
  });
  expect(drive.files.size).toBe(2);

  // Offline disables Delete backup while keeping local Disconnect enabled
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  const deleteTrigger = syncDlg.getByRole('button', { name: 'Delete backup' });
  await expect(deleteTrigger).toHaveAttribute('aria-disabled', 'true');
  await expect(
    syncDlg.getByRole('button', { name: 'Disconnect' }),
  ).not.toHaveAttribute('aria-disabled', 'true');
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(deleteTrigger).not.toHaveAttribute('aria-disabled', 'true');

  // Click Delete backup -> opens shared ConfirmDialog with Cancel focused first and readable medium body text
  await deleteTrigger.click();
  const confirmDlg = page.getByRole('dialog', { name: 'Delete Drive backup' });
  await expect(confirmDlg).toBeVisible();
  await expect(confirmDlg.locator('.confirm-message')).toContainText('chef@example.com');
  await expect(confirmDlg.locator('.confirm-message')).toContainText('Your local cookbook stays on this device.');
  const msgWeight = await confirmDlg
    .locator('.confirm-message')
    .evaluate((el) => Number(getComputedStyle(el).fontWeight));
  expect(msgWeight).toBeGreaterThanOrEqual(500);
  await expect(confirmDlg.getByRole('button', { name: 'Cancel' })).toBeFocused();

  // Cancelling keeps Drive files intact and returns to connected SyncDialog
  await confirmDlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmDlg).toBeHidden();
  expect(drive.files.size).toBe(2);

  // Confirming Delete Backup removes all hidden Drive files, disconnects, shows notice, and keeps 0px shift
  await deleteTrigger.click();
  await expect(confirmDlg).toBeVisible();
  await confirmDlg.getByRole('button', { name: 'Delete Backup' }).click();
  await expect(confirmDlg).toBeHidden();
  await expect(
    syncDlg.getByRole('button', { name: 'Connect Google Drive' }),
  ).toBeVisible();
  await expect(syncDlg.getByText('Drive backup deleted.')).toBeVisible();
  expect(drive.files.size).toBe(0);
  expect(await readDriveGeometry(page)).toEqual(geomDisconnected);

  // Local recipe is completely untouched
  await syncDlg.getByRole('button', { name: 'Close' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Keep Local Soup' }),
  ).toBeVisible();

  // Reconnect, expire session (401), and verify "Sign in & Delete" re-authenticates and deletes cleanly
  await page.getByRole('button', { name: 'Sync & Backup' }).click();
  await syncDlg.getByRole('tab', { name: 'Drive' }).click();
  await syncDlg.getByRole('button', { name: 'Connect Google Drive' }).click();
  await expect(syncDlg.getByText(/Synced just now/)).toBeVisible();
  expect(drive.files.size).toBe(1);

  drive.failNextWith401 = true;
  await syncDlg.getByRole('button', { name: 'Sync now with Google Drive' }).click();
  await expect(syncDlg.getByText('Session expired', { exact: true })).toBeVisible();

  await syncDlg.getByRole('button', { name: 'Delete backup' }).click();
  await expect(confirmDlg).toBeVisible();
  await confirmDlg.getByRole('button', { name: 'Sign in & Delete' }).click();
  await expect(syncDlg.getByText('Drive backup deleted.')).toBeVisible();
  expect(drive.files.size).toBe(0);

  expect(errors).toEqual([]);
});
