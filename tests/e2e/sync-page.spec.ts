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
    const sec = dlg.querySelector('.drive-secondary-slot')!.getBoundingClientRect();
    const box = dlg.getBoundingClientRect();
    return {
      dlgH: Math.round(box.height),
      accountY: Math.round(account.top),
      statusY: Math.round(status.top),
      btnX: Math.round(btn.left),
      btnY: Math.round(btn.top),
      btnW: Math.round(btn.width),
      btnH: Math.round(btn.height),
      secY: Math.round(sec.top),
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

  // Inline disconnect confirmation stays inside reserved secondary slot (0px shift, Cancel focused first)
  await dlg.getByRole('button', { name: 'Disconnect' }).click();
  await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await readDriveGeometry(page)).toEqual(geomMobileExpired);

  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(
    dlg.getByRole('button', { name: 'Sync now with Google Drive' }),
  ).toBeFocused();
  expect(await readDriveGeometry(page)).toEqual(geomMobileExpired);

  // Confirm disconnect -> returns to Connect Google Drive with 0px shift
  await dlg.getByRole('button', { name: 'Disconnect' }).click();
  await dlg.getByRole('button', { name: 'Disconnect' }).click();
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

  // Mobile 375px: both full-width strips stacked beneath header and above H1
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileMetrics = await page.evaluate(() => {
    const header = document.querySelector('.spine-rail')!.getBoundingClientRect();
    const toasts = [...document.querySelectorAll('.update-prompt')].map((el) =>
      el.getBoundingClientRect(),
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
      h1Top: Math.round(h1.top),
    };
  });
  expect(Math.abs(mobileMetrics.firstTop - mobileMetrics.headerBottom)).toBeLessThanOrEqual(1);
  expect(Math.abs(mobileMetrics.secondTop - mobileMetrics.firstBottom)).toBeLessThanOrEqual(1);
  expect(mobileMetrics.firstWidth).toBe(375);
  expect(mobileMetrics.secondWidth).toBe(375);
  expect(mobileMetrics.h1Top).toBeGreaterThanOrEqual(mobileMetrics.secondBottom + 8);

  // Dismissing one keeps the other visible
  await updateToast.getByRole('button', { name: 'Dismiss update notification' }).click();
  await expect(updateToast).toBeHidden();
  await expect(driveToast).toBeVisible();

  expect(errors).toEqual([]);
});
