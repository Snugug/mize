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
            const meta = JSON.parse(metaJson) as { name?: string; mimeType?: string };
            if (meta.name) name = meta.name;
            if (meta.mimeType) mimeType = meta.mimeType;
          }
        }
        if (parts[2]) {
          const contentPart = parts[2].split('\r\n\r\n').slice(1).join('\r\n\r\n');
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

test('Google Drive full lifecycle, lazy GIS, debounced auto-sync, mobile/320px CLS, and Disconnect Cancel/Confirm', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const drive = createMockDriveState();
  const { externalHosts } = await installGisAndDriveMocks(page, drive);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible();

  // Empty cookbook links cleanly to /sync with standardized label
  await expect(page.locator('main').getByRole('link', { name: 'Sync & Backup' })).toBeVisible();

  // Zero Google or Metered traffic on / when unlinked
  expect(externalHosts.filter((h) => h.includes('google') || h.includes('metered'))).toEqual([]);

  // Seed one recipe via UI
  await page.getByRole('button', { name: 'New Recipe' }).first().click();
  await page.getByLabel('Recipe Name').fill('Drive Garlic Pasta');
  await page.getByLabel('Ingredients').fill('1 lb spaghetti');
  await page.getByLabel('Procedure').fill('Boil 10 min.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Drive Garlic Pasta' })).toBeVisible();

  // Navigate to dedicated /sync page via AppNav link -> GIS script loads lazily on /sync only
  await page.getByRole('link', { name: 'Sync & Backup' }).click();
  await expect(page).toHaveURL(/\/sync$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sync & Backup' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sync & Backup' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('button', { name: 'Connect Google Drive' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  expect(externalHosts.filter((h) => h === 'accounts.google.com').length).toBeGreaterThanOrEqual(1);
  expect(externalHosts.filter((h) => h.includes('metered'))).toEqual([]);

  // Capture desktop layout geometry before Connect
  const deviceTopBefore = await page
    .getByRole('heading', { level: 2, name: 'Device Sync' })
    .evaluate((el) => Math.round(el.getBoundingClientRect().top));

  // Connect Google Drive
  await page.getByRole('button', { name: 'Connect Google Drive' }).click();
  await expect(page.locator('.drive-account')).toHaveText('chef@example.com');
  await expect(page.getByText(/Synced just now/)).toBeVisible();
  expect(drive.uploads).toBe(1);

  const deviceTopAfterConnect = await page
    .getByRole('heading', { level: 2, name: 'Device Sync' })
    .evaluate((el) => Math.round(el.getBoundingClientRect().top));
  expect(Math.abs(deviceTopAfterConnect - deviceTopBefore)).toBeLessThanOrEqual(1);

  // Edit recipe -> triggers 4s debounced auto-sync automatically
  await page.getByRole('link', { name: 'Recipes', exact: true }).click();
  await page.getByRole('button', { name: /Favorite/i }).first().click();
  await expect.poll(() => drive.uploads, { timeout: 8000 }).toBe(2);

  // Return to /sync, inject 401 expiry, verify attention dots on desktop + mobile + drawer
  await page.getByRole('link', { name: 'Sync & Backup' }).click();
  drive.failNextWith401 = true;
  await page.getByRole('button', { name: 'Sync now with Google Drive' }).click();
  await expect(page.getByRole('button', { name: 'Reconnect Google Drive' })).toBeVisible();
  await expect(page.getByText('Session expired', { exact: true })).toBeVisible();
  await expect(page.locator('.sync-link .status-dot-attention')).toBeVisible();

  // Check mobile 390px compact menu dot + NavDrawer inline dot
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.menu-trigger .status-dot-attention')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open menu — Google Drive session expired' }),
  ).toBeVisible();
  await page.getByRole('button', { name: /Open menu/ }).click();
  await page.waitForFunction(
    () => document.querySelector('.menu-trigger')?.getAttribute('aria-expanded') === 'true',
  );
  await expect(page.locator('#mobile-nav-drawer .drawer-status-dot-attention')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => !(document.getElementById('mobile-nav-drawer') as HTMLDialogElement).open,
  );

  // Check 320px narrow viewport: zero horizontal overflow and 0px shift on Reconnect -> Disconnect
  await page.setViewportSize({ width: 320, height: 700 });
  const overflow320 = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow320).toBeLessThanOrEqual(1);

  const deviceTop320Before = await page
    .getByRole('heading', { level: 2, name: 'Device Sync' })
    .evaluate((el) => Math.round(el.getBoundingClientRect().top));

  await page.getByRole('button', { name: 'Reconnect Google Drive' }).click();
  await expect(page.getByText(/Synced just now/)).toBeVisible();
  const deviceTop320AfterReconnect = await page
    .getByRole('heading', { level: 2, name: 'Device Sync' })
    .evaluate((el) => Math.round(el.getBoundingClientRect().top));
  expect(Math.abs(deviceTop320AfterReconnect - deviceTop320Before)).toBeLessThanOrEqual(1);

  // Disconnect: Cancel restores focus to Disconnect button; Confirm restores focus to Connect button
  const disconnectBtn = page.getByRole('button', { name: 'Disconnect' });
  await disconnectBtn.click();
  const dlg = page.locator('dialog[open]');
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(disconnectBtn).toBeFocused();

  await disconnectBtn.click();
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Disconnect' }).click();
  await expect(dlg).toHaveCount(0);
  const connectBtn = page.getByRole('button', { name: 'Connect Google Drive' });
  await expect(connectBtn).toBeVisible();
  await expect(connectBtn).toBeFocused();

  // File Backup invalid file error displays cleanly in reserved slot
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: 'broken.recipebook',
    mimeType: 'application/json',
    buffer: Buffer.from('{not valid'),
  });
  await expect(page.getByText('Invalid backup or recipe file.')).toBeVisible();

  // Offline disables Connect & Pair Device cleanly
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(connectBtn).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('button', { name: 'Pair Device' })).toBeDisabled();
  await page.context().setOffline(false);

  expect(errors).toEqual([]);
});

test('/sync/:code deep link renders Device Sync first above fold on mobile and Cancel replaces URL without unmounting', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const drive = createMockDriveState();
  await installGisAndDriveMocks(page, drive, { holdSignalingMs: 3000 });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sync/AB12CD34');

  const deviceHeading = page.getByRole('heading', { level: 2, name: 'Device Sync' });
  const driveHeading = page.getByRole('heading', { level: 2, name: 'Google Drive' });
  await expect(deviceHeading).toBeVisible();
  await expect(driveHeading).toBeVisible();

  const boxes = await Promise.all([
    deviceHeading.boundingBox(),
    driveHeading.boundingBox(),
  ]);
  expect(boxes[0]!.y).toBeLessThan(boxes[1]!.y);
  expect(boxes[0]!.y).toBeLessThan(300);

  // Cancel stops P2P sync, replaces URL to /sync, keeps Device Sync first, and moves focus to Pair Device
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/sync$/);
  await expect(page.getByRole('button', { name: 'Pair Device' })).toBeFocused();
  await expect(page.locator('#sync-code-input')).toHaveValue('AB12-CD34');
  const afterBoxes = await Promise.all([
    deviceHeading.boundingBox(),
    driveHeading.boundingBox(),
  ]);
  expect(afterBoxes[0]!.y).toBeLessThan(afterBoxes[1]!.y);

  expect(errors).toEqual([]);
});
