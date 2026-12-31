import { expect, test } from '@playwright/test';

const SAMPLE_PROMPT_API_RECIPE = {
  isRecipe: true,
  name: 'Sheet Pan Miso Salmon',
  source: 'Family Kitchen',
  yieldText: '4 servings',
  difficulty: 'easy',
  equipment: ['Baking sheet', 'Mixing bowl'],
  dishPhotoIndex: -1,
  groups: [
    {
      title: 'Glaze & Roast',
      ingredients: [
        '4 salmon fillets',
        '2 tbsp white miso',
        '1 tbsp mirin',
        '1 tsp sesame oil',
      ],
      procedureLines: [
        'Whisk miso, mirin, and sesame oil together.',
        'Brush glaze onto salmon and roast at 425°F for 12 minutes.',
      ],
      activeMinutes: 8,
      inactiveMinutes: 12,
      restMinutes: 2,
    },
  ],
};

test('missing LanguageModel falls back to Gemini API key gate with zero console errors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('typekit')) {
      errors.push(msg.text());
    }
  });

  await page.addInitScript(() => {
    delete (self as unknown as Record<string, unknown>).LanguageModel;
  });

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/recipe/new');
  await page.getByRole('button', { name: 'Import recipe' }).click();

  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('tab', { name: 'File' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(dialog).not.toContainText('Set up Gemini API key');
  const baseBox = await dialog.boundingBox();

  for (const tab of ['Link', 'Scan', 'Text'] as const) {
    await dialog.getByRole('tab', { name: tab }).click();
    await expect(
      dialog.getByRole('button', { name: 'Set up Gemini API key' }),
    ).toBeVisible();
    const box = await dialog.boundingBox();
    expect(Math.abs(box!.width - baseBox!.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(box!.height - baseBox!.height)).toBeLessThanOrEqual(1);
  }

  expect(errors).toEqual([]);
});

test('available Prompt API enables offline Text and multimodal Scan without an API key while keeping File default', async ({
  page,
  context,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.addInitScript((recipeJson) => {
    const calls: Array<{ modality: string; hasImage: boolean }> = [];
    (window as unknown as Record<string, unknown>).__promptApiCalls = calls;

    const makeSession = (modality: string) => ({
      contextWindow: 8192,
      contextUsage: 300,
      measureContextUsage: async () => 250,
      clone: async () => makeSession(modality),
      prompt: async (input: unknown) => {
        const hasImage =
          Array.isArray(input) &&
          input.some((msg) => {
            const content = (msg as { content?: unknown[] }).content;
            return (
              Array.isArray(content) &&
              content.some((part) => {
                const p = part as { type?: string; value?: unknown };
                return p.type === 'image' && p.value instanceof Blob;
              })
            );
          });
        calls.push({ modality, hasImage });
        if (hasImage) {
          const imageCallIndex = calls.filter((c) => c.hasImage).length;
          return imageCallIndex === 2
            ? '[DISH_PHOTO]'
            : 'Sheet Pan Miso Salmon\n4 salmon fillets, 2 tbsp miso. Roast 12 min.';
        }
        return recipeJson;
      },
      destroy: () => {},
    });

    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: async () => 'available',
      create: async (opts?: { expectedInputs?: Array<{ type: string }> }) => {
        const hasImageInput = Boolean(
          opts?.expectedInputs?.some((i) => i.type === 'image'),
        );
        return makeSession(hasImageInput ? 'multimodal' : 'text');
      },
    };
  }, JSON.stringify(SAMPLE_PROMPT_API_RECIPE));

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/recipe/new');
  const importBtn = page.getByRole('button', { name: 'Import recipe' });
  await expect(importBtn).toBeEnabled();

  await importBtn.click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();

  // Default tab remains File with centered square drop zone and aligned footer dividers
  await expect(dialog.getByRole('tab', { name: 'File' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(dialog).not.toContainText('Set up Gemini API key');
  const fileBox = await dialog.boundingBox();
  const fileDropBox = await dialog.locator('.file-drop').boundingBox();
  expect(Math.abs(fileDropBox!.width - fileDropBox!.height)).toBeLessThanOrEqual(2);
  const footAlign = await page.evaluate(() => {
    const railFoot = document.querySelector('dialog[open] .rail-foot')!.getBoundingClientRect();
    const mainFoot = document.querySelector('dialog[open] .modal-footer')!.getBoundingClientRect();
    return Math.abs(railFoot.top - mainFoot.top);
  });
  expect(footAlign).toBeLessThanOrEqual(1);

  // Link still requires Gemini API key
  await dialog.getByRole('tab', { name: 'Link' }).click();
  await expect(
    dialog.getByRole('button', { name: 'Set up Gemini API key' }),
  ).toBeVisible();

  // Scan opens directly without key gate, shows square Add page grid (no titles, no x/y, no Dish photo)
  await dialog.getByRole('tab', { name: 'Scan' }).click();
  await expect(dialog.getByRole('group', { name: 'Recipe pages' })).toBeVisible();
  await expect(dialog).not.toContainText('Dish photo');
  await expect(dialog).not.toContainText('0/6');
  const addTileBox = await dialog.locator('.add-tile').boundingBox();
  expect(Math.abs(addTileBox!.width - addTileBox!.height)).toBeLessThanOrEqual(2);
  const scanBox = await dialog.boundingBox();
  expect(Math.abs(scanBox!.width - fileBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(scanBox!.height - fileBox!.height)).toBeLessThanOrEqual(1);

  // Attach recipe page + dish photo in Scan grid and import via multimodal Prompt API without API key
  await dialog
    .locator('.pages-grid input[type="file"]')
    .setInputFiles([
      'apps/web/public/icons/icon-192.png',
      'apps/web/public/icons/icon-192.png',
    ]);
  await expect(dialog.locator('.page-tile')).toHaveCount(2);

  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'Sheet Pan Miso Salmon' }),
  ).toBeVisible();
  await expect(page.locator('.photo-preview-img')).toBeVisible();

  // Verify offline Text import works completely offline with clean textarea only (no Dish photo)
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Import recipe' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: 'Text' }).click();
  await expect(dialog.getByLabel('Recipe text')).toBeVisible();
  await expect(dialog).not.toContainText('Dish photo');
  await dialog
    .getByLabel('Recipe text')
    .fill('Sheet Pan Miso Salmon: 4 fillets, 2 tbsp miso. Roast 12 min.');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await context.setOffline(false);

  const calls = await page.evaluate(
    () =>
      (window as unknown as {
        __promptApiCalls: Array<{ modality: string; hasImage: boolean }>;
      }).__promptApiCalls,
  );
  expect(calls).toEqual([
    { modality: 'multimodal', hasImage: true },
    { modality: 'multimodal', hasImage: true },
    { modality: 'text', hasImage: false },
    { modality: 'text', hasImage: false },
  ]);
  expect(pageErrors).toEqual([]);
});

for (const viewport of [
  { width: 1280, height: 860 },
  { width: 375, height: 812 },
]) {
  test(`download gate handles NotAllowedError, Retry, progress, focus order, live announcement, and 0px heading shift at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      let state: 'downloadable' | 'available' = 'downloadable';
      let attempt = 0;
      let finishDownload: (() => void) | null = null;
      let emitProgress: ((loaded: number) => void) | null = null;

      (window as unknown as Record<string, unknown>).__dlCtrl = {
        emitProgress: (loaded: number) => emitProgress?.(loaded),
        finish: () => {
          state = 'available';
          finishDownload?.();
        },
      };

      const makeSession = () => ({
        contextWindow: 8192,
        contextUsage: 100,
        measureContextUsage: async () => 100,
        clone: async () => makeSession(),
        prompt: async () => '{}',
        destroy: () => {},
      });

      (window as unknown as Record<string, unknown>).LanguageModel = {
        availability: async (opts?: { expectedInputs?: Array<{ type: string }> }) => {
          const isScan = Boolean(
            opts?.expectedInputs?.some((i) => i.type === 'image'),
          );
          return isScan ? state : 'unavailable';
        },
        create: async (opts?: { monitor?: (m: EventTarget) => void }) => {
          attempt += 1;
          if (attempt === 1) {
            throw new DOMException('Activation required', 'NotAllowedError');
          }
          if (attempt === 2) {
            throw new Error('Disk error');
          }
          if (state === 'downloadable') {
            const monitor = new EventTarget();
            opts?.monitor?.(monitor);
            emitProgress = (loaded: number) => {
              const ev = new Event('downloadprogress');
              Object.assign(ev, { loaded, total: 1 });
              monitor.dispatchEvent(ev);
            };
            await new Promise<void>((resolve) => {
              finishDownload = resolve;
            });
          }
          return makeSession();
        },
      };
    });

    await page.setViewportSize(viewport);
    await page.goto('/recipe/new');
    await page.getByRole('button', { name: 'Import recipe' }).click();

    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();
    const modalBox = await dialog.boundingBox();

    // Text is unavailable -> shows single Set up Gemini API key button
    await dialog.getByRole('tab', { name: 'Text' }).click();
    await expect(
      dialog.getByRole('button', { name: 'Set up Gemini API key' }),
    ).toBeVisible();

    // Scan is downloadable -> shows Download gate with identical modal size
    await dialog.getByRole('tab', { name: 'Scan' }).click();
    const heading = dialog.getByRole('heading', { name: 'AI model required' });
    await expect(heading).toBeVisible();
    const gateModalBox = await dialog.boundingBox();
    expect(Math.abs(gateModalBox!.width - modalBox!.width)).toBeLessThanOrEqual(
      1,
    );
    expect(
      Math.abs(gateModalBox!.height - modalBox!.height),
    ).toBeLessThanOrEqual(1);

    const headingIdleY = (await heading.boundingBox())!.y;

    // Attempt 1: NotAllowedError -> zero vertical shift of heading, stays Download model
    await dialog.getByRole('button', { name: 'Download model' }).click();
    await expect(dialog.getByRole('alert')).toContainText(
      'Select Download model to start.',
    );
    const headingNotAllowedY = (await heading.boundingBox())!.y;
    expect(Math.abs(headingNotAllowedY - headingIdleY)).toBeLessThanOrEqual(1);

    // Attempt 2: generic error -> zero vertical shift of heading, button becomes Retry
    await dialog.getByRole('button', { name: 'Download model' }).click();
    await expect(dialog.getByRole('alert')).toContainText(
      'Could not download AI model.',
    );
    const retryBtn = dialog.getByRole('button', { name: 'Retry' });
    await expect(retryBtn).toBeVisible();
    const headingErrorY = (await heading.boundingBox())!.y;
    expect(Math.abs(headingErrorY - headingIdleY)).toBeLessThanOrEqual(1);

    // Attempt 3: Downloading -> focus moves to heading, 0px heading shift, native <progress max="1"> updates
    await retryBtn.click();
    const dlHeading = dialog.getByRole('heading', {
      name: 'Downloading AI model…',
    });
    await expect(dlHeading).toBeVisible();
    await expect(dlHeading).toBeFocused();
    const headingDlY = (await dlHeading.boundingBox())!.y;
    expect(Math.abs(headingDlY - headingIdleY)).toBeLessThanOrEqual(1);

    const progressEl = dialog.locator('progress.progress-bar');
    await expect(progressEl).toHaveAttribute('max', '1');
    await page.evaluate(() => {
      (
        window as unknown as { __dlCtrl: { emitProgress: (n: number) => void } }
      ).__dlCtrl.emitProgress(0.4);
    });
    await expect(progressEl).toHaveAttribute('value', '0.4');
    await expect(dialog).toContainText('40%');

    // Cross-tab isolation: switching to unavailable Text mid-download still shows key button (never Scan progress)
    await dialog.getByRole('tab', { name: 'Text' }).click();
    await expect(
      dialog.getByRole('button', { name: 'Set up Gemini API key' }),
    ).toBeVisible();
    await dialog.getByRole('tab', { name: 'Scan' }).click();
    await expect(dlHeading).toBeVisible();

    // Finish download -> announces readiness in sr-only polite live region and focuses Scan file input
    await page.evaluate(() => {
      (
        window as unknown as { __dlCtrl: { finish: () => void } }
      ).__dlCtrl.finish();
    });
    await expect(dialog.getByRole('group', { name: 'Recipe pages' })).toBeVisible();
    await expect(
      dialog.locator('p.sr-only[role="status"][aria-live="polite"]'),
    ).toHaveText('On-device AI model ready.');
    const focusedTag = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      type: (document.activeElement as HTMLInputElement | null)?.type ?? '',
    }));
    expect(focusedTag).toEqual({ tag: 'INPUT', type: 'file' });

    expect(pageErrors).toEqual([]);
  });
}

test('handles mid-session model eviction, QuotaExceededError inline Set up key recovery, and Gemini key precedence', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.addInitScript(() => {
    let availabilityState: 'available' | 'downloadable' = 'available';
    let quotaFail = true;
    let lmCreateCount = 0;

    (window as unknown as Record<string, unknown>).__testState = {
      evictModel: () => {
        availabilityState = 'downloadable';
      },
      getLmCreateCount: () => lmCreateCount,
    };

    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: async () => availabilityState,
      create: async () => {
        lmCreateCount += 1;
        return {
          contextWindow: 4096,
          contextUsage: 100,
          measureContextUsage: async () => 100,
          prompt: async () => {
            if (quotaFail) {
              throw new DOMException('Over quota', 'QuotaExceededError');
            }
            return '{}';
          },
          destroy: () => {},
        };
      },
    };
  });

  let geminiHits = 0;
  await page.route(
    'https://generativelanguage.googleapis.com/v1beta/models/*:generateContent',
    async (route) => {
      geminiHits += 1;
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
                      name: 'Cloud Parsed Chili',
                      source: '',
                      yieldText: '6 servings',
                      difficulty: 'medium',
                      equipment: ['Dutch oven'],
                      groups: [
                        {
                          title: 'Simmer',
                          ingredients: ['1 lb beans'],
                          procedureLines: ['Simmer 45 minutes.'],
                          activeMinutes: 10,
                          inactiveMinutes: 45,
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

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/recipe/new');
  await page.getByRole('button', { name: 'Import recipe' }).click();

  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('tab', { name: 'Text' }).click();
  await dialog.getByLabel('Recipe text').fill('Very long recipe text here...');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();

  // QuotaExceededError shows concise message + inline Set up key action
  await expect(dialog.getByRole('alert')).toContainText(
    'Recipe text is too long for on-device AI. Shorten it.',
  );
  const setupKeyBtn = dialog.getByRole('button', { name: 'Set up key' });
  await expect(setupKeyBtn).toBeVisible();

  // Mid-session model eviction -> clicking Import transitions cleanly back to Download gate
  await page.evaluate(() => {
    (
      window as unknown as { __testState: { evictModel: () => void } }
    ).__testState.evictModel();
  });
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: 'AI model required' }),
  ).toBeVisible();

  // Navigate to API Key via Use API key, save a key, and verify Gemini takes precedence over Prompt API
  const lmBeforeKey = await page.evaluate(
    () =>
      (window as unknown as { __testState: { getLmCreateCount: () => number } })
        .__testState.getLmCreateCount(),
  );
  await dialog.getByRole('button', { name: 'Use API key' }).click();
  await dialog
    .getByLabel('Gemini API key')
    .fill('AIzaSyPrecedenceKeyTest123456789');
  await dialog.getByLabel('Save encrypted locally').uncheck();
  await dialog.getByRole('button', { name: 'Save Key' }).click();

  await dialog.getByRole('tab', { name: 'Text' }).click();
  await dialog.getByLabel('Recipe text').fill('Chili recipe text');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();

  expect(geminiHits).toBe(1);
  const lmAfterKey = await page.evaluate(
    () =>
      (window as unknown as { __testState: { getLmCreateCount: () => number } })
        .__testState.getLmCreateCount(),
  );
  expect(lmAfterKey).toBe(lmBeforeKey);
  await expect(
    page.getByRole('heading', { name: 'Cloud Parsed Chili' }),
  ).toBeVisible();
  expect(pageErrors).toEqual([]);
});
