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

test('guides Gemini API key onboarding, encrypts at rest, imports URL into editor draft, and supports Forget Key', async ({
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

  // First-time onboarding step links directly to Google AI Studio
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Connect Gemini' })).toBeVisible();
  const studioLink = dialog.getByRole('link', { name: 'Google AI Studio' });
  await expect(studioLink).toHaveAttribute(
    'href',
    'https://aistudio.google.com/api-keys',
  );

  // Empty submit shows validation message
  await dialog.getByRole('button', { name: 'Save & Continue' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Paste your Gemini API key');

  // Paste key, toggle visibility, save encrypted
  const keyInput = dialog.getByLabel('Gemini API key');
  const testKey = 'AIzaSyPlaywrightEncryptedKey12345';
  await keyInput.fill(testKey);

  const toggleBtn = dialog.getByRole('button', { name: 'Show API key' });
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
  await toggleBtn.click();
  await expect(keyInput).toHaveAttribute('type', 'text');

  await dialog.getByRole('button', { name: 'Save & Continue' }).click();
  await expect(dialog.getByRole('heading', { name: 'Import Recipe' })).toBeVisible();
  // Manage Key is a compact bottom-left icon, not a top bar
  await expect(
    dialog.getByRole('button', { name: 'Manage Gemini API key' }),
  ).toBeVisible();
  await expect(dialog).not.toContainText('Encrypted key');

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

  // Reload to confirm encrypted persistence across reloads
  await page.reload();
  await page.getByRole('button', { name: 'Import recipe' }).click();
  await expect(dialog.getByRole('heading', { name: 'Import Recipe' })).toBeVisible();

  // Paste public URL and import into editor draft; verify spinner while working
  await dialog
    .getByLabel('Recipe link or text')
    .fill('https://example.com/herb-roast-chicken');
  await dialog.getByRole('button', { name: 'Import Recipe' }).click();
  await expect(dialog.locator('.spinner').first()).toBeVisible();
  await expect(dialog.locator('.progress-track.is-active')).toBeVisible();

  await expect(dialog).toBeHidden();
  expect(captured.url).toContain('/gemini-helium:generateContent');
  expect(captured.key).toBe(testKey);
  expect(captured.body?.tools).toEqual([{ url_context: {} }]);
  expect(
    (captured.body?.generationConfig as Record<string, unknown>)?.thinkingConfig,
  ).toEqual({ thinkingLevel: 'MEDIUM' });

  // Editor hydrated as unsaved draft with parsed groups and times
  await expect(page.getByRole('heading', { name: 'Crisp Herb Roast Chicken' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discard' })).toBeVisible();

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/recipe\//);
  await expect(page.getByRole('heading', { name: 'Crisp Herb Roast Chicken' })).toBeVisible();
  const sourceLink = page.getByRole('link', { name: 'example.com' });
  await expect(sourceLink).toBeVisible();
  await expect(sourceLink).toHaveAttribute('href', 'https://example.com/herb-roast-chicken');
  await expect(page.getByText('Inactive 55 min').first()).toBeVisible();
  await expect(page.getByText('Rest 15 min').first()).toBeVisible();

  // Reopen editor -> bottom-left Manage Key icon -> Forget Key
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Import recipe' }).click();
  await expect(dialog).toContainText('Replaces current editor fields');
  await dialog.getByRole('button', { name: 'Manage Gemini API key' }).click();
  await expect(dialog.getByLabel('Gemini API key')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Forget Key' }).click();
  await expect(dialog).toContainText('API key removed');

  expect(errors).toEqual([]);
});

test('handles paywalled URL recovery, photo attachment, and compact mobile header', async ({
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
              urlContextMetadata: {
                urlMetadata: [
                  { urlRetrievalStatus: 'URL_RETRIEVAL_STATUS_PAYWALL' },
                ],
              },
              content: { parts: [{ text: 'Login required' }] },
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

  // Save session-only key
  await dialog.getByLabel('Gemini API key').fill('AIzaSySessionOnlyKey123456789');
  await dialog.getByLabel('Save encrypted on this device').uncheck();
  await dialog.getByRole('button', { name: 'Save & Continue' }).click();
  await expect(
    dialog.getByRole('button', { name: 'Manage Gemini API key' }),
  ).toBeVisible();

  // Paywalled URL keeps modal open with clear guidance
  await dialog
    .getByLabel('Recipe link or text')
    .fill('https://cooking.nytimes.com/recipes/12345-secret');
  await dialog.getByRole('button', { name: 'Import Recipe' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Paste the recipe text');

  // Attach a real PNG photo, toggle dish photo pill, and remove
  await dialog.locator('input[type="file"]').setInputFiles('public/icons/icon-192.png');
  await expect(dialog.getByRole('list', { name: 'Attached photos' })).toBeVisible();
  const dishToggle = dialog.getByRole('button', {
    name: 'Use icon-192.png as dish photo',
  });
  await expect(dishToggle).toHaveAttribute('aria-pressed', 'false');
  await dishToggle.click();
  await expect(dishToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(dishToggle).toContainText('Dish');
  await dialog.getByRole('button', { name: 'Remove icon-192.png' }).click();
  await expect(dialog.getByRole('list', { name: 'Attached photos' })).toBeHidden();

  // Esc closes modal and returns focus cleanly without errors
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Verify dishPhotoIndex from Gemini auto-attaches dish photo to the recipe editor
  await page.unroute(
    'https://generativelanguage.googleapis.com/v1beta/models/*:generateContent',
  );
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
                      equipment: [],
                      dishPhotoIndex: 0,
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

  await page.getByRole('button', { name: 'Import recipe' }).click();
  await dialog.locator('input[type="file"]').setInputFiles('public/icons/icon-192.png');
  await dialog.getByRole('button', { name: 'Import Recipe' }).click();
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

  expect(errors).toEqual([]);
});
