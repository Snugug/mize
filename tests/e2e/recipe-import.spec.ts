import { expect, test } from '@playwright/test';

const MOCK_RECIPE_RESPONSE = {
  candidates: [
    {
      finishReason: 'STOP',
      urlContextMetadata: {
        urlMetadata: [{ urlRetrievalStatus: 'URL_RETRIEVAL_STATUS_SUCCESS' }],
      },
      content: {
        parts: [
          {
            text: JSON.stringify({
              name: 'Crisp Herb Roast Chicken',
              source: 'https://example.com/herb-roast-chicken',
              yieldText: 'Serves 4',
              difficulty: 'medium',
              equipment: ['Cast-iron skillet', 'Roasting rack'],
              groups: [
                {
                  title: 'Season',
                  ingredients: [
                    '1 whole chicken (4 lb)',
                    '2 tbsp olive oil',
                    '1 tbsp kosher salt',
                  ],
                  procedureLines: ['Pat chicken dry, rub with oil and salt.'],
                  activeMinutes: 10,
                  inactiveMinutes: 0,
                  restMinutes: 0,
                },
                {
                  title: 'Roast',
                  ingredients: ['4 sprigs thyme', '1 lemon, halved'],
                  procedureLines: [
                    'Roast at 425°F for 55 minutes until golden.',
                    'Rest 15 minutes before carving.',
                  ],
                  activeMinutes: 0,
                  inactiveMinutes: 55,
                  restMinutes: 15,
                },
              ],
            }),
          },
        ],
      },
    },
  ],
};

test('left spine rail keeps fixed modal size across all 5 states, encrypts key, imports Link, and supports Forget Key', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  const captured: { url: string; key: string; body: Record<string, unknown> | null } = {
    url: '',
    key: '',
    body: null,
  };
  await page.route(
    'https://generativelanguage.googleapis.com/v1beta/models/*:generateContent',
    async (route) => {
      const req = route.request();
      captured.url = req.url();
      captured.key = req.headers()['x-goog-api-key'] ?? '';
      captured.body = req.postDataJSON() as Record<string, unknown>;
      await new Promise((r) => setTimeout(r, 250));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MOCK_RECIPE_RESPONSE),
      });
    },
  );

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/recipe/new');

  const importBtn = page.getByRole('button', { name: 'Import recipe' });
  await expect(importBtn).toBeVisible();
  await expect(importBtn).toBeEnabled();

  // Zero layout shift on hover
  const beforeBox = await importBtn.boundingBox();
  await importBtn.hover();
  const afterBox = await importBtn.boundingBox();
  expect(Math.abs(afterBox!.width - beforeBox!.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(afterBox!.height - beforeBox!.height)).toBeLessThanOrEqual(0.5);

  await importBtn.click();

  // Default view without a Gemini key is File (.mizerecipe)
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('tab', { name: 'File' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(dialog).toContainText('.mizerecipe file');
  const fileBox = await dialog.boundingBox();

  // Clicking Link without key shows single Set up Gemini API key action without changing modal size
  await dialog.getByRole('tab', { name: 'Link' }).click();
  await expect(
    dialog.getByRole('button', { name: 'Set up Gemini API key' }),
  ).toBeVisible();
  const gateBox = await dialog.boundingBox();
  expect(Math.abs(gateBox!.width - fileBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(gateBox!.height - fileBox!.height)).toBeLessThanOrEqual(1);

  // Navigate to API Key setup -> modal stays exact same size
  await dialog.getByRole('button', { name: 'Set up Gemini API key' }).click();
  const keyBox = await dialog.boundingBox();
  expect(Math.abs(keyBox!.width - fileBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(keyBox!.height - fileBox!.height)).toBeLessThanOrEqual(1);

  const studioLink = dialog.getByRole('link', { name: 'Google AI Studio' });
  await expect(studioLink).toHaveAttribute(
    'href',
    'https://aistudio.google.com/api-keys',
  );

  // Empty submit shows validation message
  await dialog.getByRole('button', { name: 'Save Key' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Paste your Gemini API key');

  // Paste key, toggle visibility, save encrypted
  const keyInput = dialog.getByLabel('Gemini API key');
  const testKey = 'AIzaSyPlaywrightEncryptedKey12345';
  await keyInput.fill(testKey);

  const toggleBtn = dialog.getByRole('button', { name: 'Show API key' });
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
  await toggleBtn.click();
  await expect(keyInput).toHaveAttribute('type', 'text');

  await dialog.getByRole('button', { name: 'Save Key' }).click();
  await expect(dialog.getByRole('tab', { name: 'Link' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // Link pane has URL field ONLY (no dish photo upload) and exact same modal size
  await expect(dialog.getByLabel('Recipe URL')).toBeVisible();
  await expect(dialog).not.toContainText('Dish photo');
  const linkBox = await dialog.boundingBox();
  expect(Math.abs(linkBox!.width - fileBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(linkBox!.height - fileBox!.height)).toBeLessThanOrEqual(1);
  await expect(dialog.locator('.modal-footer')).toHaveCSS('border-top-width', '1px');

  // Check Scan and Text tabs keep exact same modal size (no Dish photo, no visible titles)
  await dialog.getByRole('tab', { name: 'Scan' }).click();
  await expect(dialog.getByRole('group', { name: 'Recipe pages' })).toBeVisible();
  await expect(dialog).not.toContainText('Dish photo');
  const scanBox = await dialog.boundingBox();
  expect(Math.abs(scanBox!.height - fileBox!.height)).toBeLessThanOrEqual(1);

  await dialog.getByRole('tab', { name: 'Text' }).click();
  await expect(dialog.getByLabel('Recipe text')).toBeVisible();
  await expect(dialog).not.toContainText('Dish photo');
  const textBox = await dialog.boundingBox();
  expect(Math.abs(textBox!.height - fileBox!.height)).toBeLessThanOrEqual(1);

  // Verify zero plaintext key in localStorage and encrypted at rest in IndexedDB
  const storageCheck = await page.evaluate(async (needle) => {
    const lsDump = JSON.stringify(localStorage);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('mize-recipes');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('secrets', 'readonly');
    const store = tx.objectStore('secrets');
    const rec = await new Promise<Record<string, unknown> | undefined>(
      (resolve, reject) => {
        const r = store.get('secret:gemini-api-key');
        r.onsuccess = () => resolve(r.result as Record<string, unknown> | undefined);
        r.onerror = () => reject(r.error);
      },
    );
    const keyRec = await new Promise<{ key?: CryptoKey } | undefined>(
      (resolve, reject) => {
        const r = store.get('key:master');
        r.onsuccess = () => resolve(r.result as { key?: CryptoKey } | undefined);
        r.onerror = () => reject(r.error);
      },
    );
    db.close();
    const cipherText = rec?.ciphertext
      ? new TextDecoder().decode(new Uint8Array(rec.ciphertext as ArrayBuffer))
      : '';
    return {
      lsHasKey: lsDump.includes(needle),
      cipherHasKey: cipherText.includes(needle),
      hasCipher: Boolean(rec?.ciphertext),
      keyExtractable: keyRec?.key?.extractable,
    };
  }, testKey);

  expect(storageCheck.lsHasKey).toBe(false);
  expect(storageCheck.hasCipher).toBe(true);
  expect(storageCheck.cipherHasKey).toBe(false);
  expect(storageCheck.keyExtractable).toBe(false);

  // Reload -> defaults to Link tab because encrypted key persists
  await page.reload();
  await page.getByRole('button', { name: 'Import recipe' }).click();
  await expect(dialog.getByLabel('Recipe URL')).toBeVisible();

  await dialog
    .getByLabel('Recipe URL')
    .fill('https://example.com/herb-roast-chicken');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog.locator('.spinner, .spinner-light')).toHaveCount(0);
  await expect(dialog.locator('.progress-track.is-active')).toBeVisible();

  await expect(dialog).toBeHidden();
  expect(captured.url).toContain('/gemini-helium:generateContent');
  expect(captured.key).toBe(testKey);
  expect(captured.body?.tools).toEqual([{ url_context: {} }]);
  expect(
    (captured.body?.generationConfig as Record<string, unknown>)?.thinkingConfig,
  ).toEqual({ thinkingLevel: 'MEDIUM' });

  await expect(
    page.getByRole('heading', { name: 'Crisp Herb Roast Chicken' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discard' })).toBeVisible();

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/recipe\/(?!new)/);
  const sourceLink = page.getByRole('link', { name: 'example.com' });
  await expect(sourceLink).toBeVisible();
  await expect(sourceLink).toHaveAttribute(
    'href',
    'https://example.com/herb-roast-chicken',
  );
  await expect(page.getByText('Inactive 55 min').first()).toBeVisible();
  await expect(page.getByText('Rest 15 min').first()).toBeVisible();

  // Reopen editor -> API Key rail item -> Forget Key
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Import recipe' }).click();
  await expect(dialog).toContainText('Replaces current draft');
  await dialog.getByRole('button', { name: 'API Key', exact: true }).click();
  await expect(dialog.getByLabel('Gemini API key')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Forget Key' }).click();
  await expect(dialog).toContainText('API key removed');

  expect(errors).toEqual([]);
});

test('handles Scan roles split, full-bleed hero scrim, Web Share .mizerecipe, and file round-trip on mobile & desktop', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.route(
    'https://generativelanguage.googleapis.com/v1beta/models/*:generateContent',
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      name: 'Plated Pasta',
                      source: '',
                      yieldText: '2 servings',
                      difficulty: 'easy',
                      equipment: ['Saucepan'],
                      dishPhotoIndex: 1,
                      groups: [
                        {
                          title: 'Cook',
                          ingredients: ['8 oz pasta'],
                          procedureLines: ['Boil 9 minutes.'],
                          activeMinutes: 2,
                          inactiveMinutes: 9,
                          restMinutes: 0,
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    },
  );

  // Mobile 375x812 viewport: "New Recipe" stays single-row beside compact Import/Cancel/Save
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/recipe/new');

  const mobileHeader = await page.evaluate(() => {
    const h1 = document.querySelector('.ed-title')!.getBoundingClientRect();
    const actions = document.querySelector('.ed-actions')!.getBoundingClientRect();
    return {
      titleHeight: h1.height,
      actionsRight: actions.right,
      viewportWidth: window.innerWidth,
    };
  });
  expect(mobileHeader.titleHeight).toBeLessThan(52);
  expect(mobileHeader.actionsRight).toBeLessThanOrEqual(mobileHeader.viewportWidth);

  await page.getByRole('button', { name: 'Import recipe' }).click();
  const dialog = page.locator('dialog[open]');

  // Save session-only key via API Key rail item
  await dialog.getByRole('button', { name: 'API Key', exact: true }).click();
  await dialog.getByLabel('Gemini API key').fill('AIzaSySessionOnlyKey123456789');
  await dialog.getByLabel('Save encrypted locally').uncheck();
  await dialog.getByRole('button', { name: 'Save Key' }).click();

  // Switch to Scan tab: attach a recipe page + dish photo in square grid
  await dialog.getByRole('tab', { name: 'Scan' }).click();
  await dialog
    .locator('.pages-grid input[type="file"]')
    .setInputFiles([
      'apps/web/public/icons/icon-192.png',
      'apps/web/public/icons/icon-192.png',
    ]);
  await expect(dialog.locator('.page-tile')).toHaveCount(2);

  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.photo-preview-img')).toBeVisible();

  // Save recipe with photo and verify full-bleed hero scrim on BOTH mobile and widescreen
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/recipe\/(?!new)/);
  await expect(page.locator('.hero.has-image .hero-img')).toBeVisible();

  for (const vp of [
    { width: 375, height: 812 },
    { width: 1280, height: 860 },
  ]) {
    await page.setViewportSize(vp);
    const heroMetrics = await page.evaluate(() => {
      const inner = document.querySelector('.hero-inner')!.getBoundingClientRect();
      const img = document.querySelector('.hero-img')!.getBoundingClientRect();
      const info = document.querySelector('.hero-info')!.getBoundingClientRect();
      return {
        innerWidth: inner.width,
        imgWidth: img.width,
        infoWidth: info.width,
        innerHeight: inner.height,
        imgHeight: img.height,
      };
    });
    expect(Math.abs(heroMetrics.imgWidth - heroMetrics.innerWidth)).toBeLessThanOrEqual(1);
    expect(Math.abs(heroMetrics.imgHeight - heroMetrics.innerHeight)).toBeLessThanOrEqual(1);
    expect(heroMetrics.infoWidth).toBeGreaterThan(heroMetrics.innerWidth - 64);
  }

  // Trigger Web Share on the saved recipe with photo and verify .mizerecipe bundle
  await page.evaluate(() => {
    (window as unknown as { __shared: unknown }).__shared = null;
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data: ShareData) => Boolean(data.files && data.files.length > 0),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        const file = data.files?.[0];
        (window as unknown as { __shared: unknown }).__shared = {
          keys: Object.keys(data),
          title: data.title,
          name: file?.name,
          text: file ? await file.text() : '',
        };
      },
    });
  });

  await page.getByRole('button', { name: 'Share recipe' }).click();
  await page.waitForFunction(
    () => (window as unknown as { __shared: unknown }).__shared !== null,
  );
  const shared = await page.evaluate(
    () =>
      (window as unknown as {
        __shared: {
          keys: string[];
          title?: string;
          name: string;
          text: string;
        };
      }).__shared,
  );
  expect(shared.keys).toEqual(['files']);
  expect(shared.title).toBeUndefined();
  expect(shared.name).toBe('plated-pasta.mizerecipe');

  // Round-trip: import the shared .mizerecipe file via File tab into a new recipe editor
  await page.goto('/recipe/new');
  await page.getByRole('button', { name: 'Import recipe' }).click();
  const fileDialog = page.locator('dialog[open]');
  await fileDialog.getByRole('tab', { name: 'File' }).click();
  const nodeBuffer = (
    globalThis as unknown as { Buffer: { from(s: string, enc: string): never } }
  ).Buffer;
  const fileInput = fileDialog.locator('.file-pane input[type="file"]');
  await expect(fileInput).not.toHaveAttribute('accept');
  await fileInput.setInputFiles({
    name: shared.name,
    mimeType: '',
    buffer: nodeBuffer.from(shared.text, 'utf8'),
  });
  await expect(fileDialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Plated Pasta' })).toBeVisible();
  await expect(page.locator('.photo-preview-img')).toBeVisible();

  expect(errors).toEqual([]);
});
