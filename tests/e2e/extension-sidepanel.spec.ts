import { expect, test, type Page } from '@playwright/test';
import { readArchive } from '$lib/sync/archive';
import { normalizeCode } from '$lib/sync/code';
import { renderQrSvg } from '$lib/sync/qr';

async function installExtensionMocks(page: Page): Promise<void> {
  await page.route('https://magicmonster.metered.live/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '[]',
    });
  });

  await page.addInitScript(() => {
    const NativeWS = window.WebSocket;
    class MockSignalingSocket extends EventTarget {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = 1;
      url: string;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;

      constructor(url: string | URL) {
        super();
        this.url = String(url);
        queueMicrotask(() => {
          const ev = new Event('open');
          this.onopen?.(ev);
          this.dispatchEvent(ev);
        });
      }

      send(): void {}
      close(): void {
        this.readyState = 3;
      }
    }

    (window as unknown as { WebSocket: typeof WebSocket }).WebSocket = new Proxy(
      NativeWS,
      {
        construct(target, args: [string | URL, ...(string | string[])[]]) {
          const url = String(args[0] ?? '');
          if (url.includes('metered.ca')) {
            return new MockSignalingSocket(url) as unknown as WebSocket;
          }
          return new target(...args);
        },
      },
    );

    const downloads: Array<{ filename: string; promise: Promise<string> }> = [];
    const blobMap = new Map<string, Blob>();
    const origCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = origCreate(obj);
      if (obj instanceof Blob) blobMap.set(url, obj);
      return url;
    };
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function clickSpy() {
      if (this.download && this.download.endsWith('.mizerecipe')) {
        const blob = blobMap.get(this.href);
        if (blob) {
          downloads.push({ filename: this.download, promise: blob.text() });
        }
        return;
      }
      return origClick.call(this);
    };

    let copiedText = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copiedText = text;
        },
      },
    });

    let scrapeCalls = 0;
    let promptAborted = false;
    const scrapedPayload = {
      url: 'https://kitchen.example.com/recipes/miso-butter-pasta',
      title: 'Miso Butter Pasta',
      originHost: 'kitchen.example.com',
      structured: {
        name: 'Miso Butter Pasta',
        yieldText: '4 servings',
        prepMinutes: 10,
        cookMinutes: 15,
        totalMinutes: 25,
        ingredients: [
          '1 lb spaghetti',
          '4 tbsp unsalted butter',
          '2 tbsp white miso',
          '1/2 cup parmesan',
        ],
        instructions: [
          {
            steps: [
              'Boil salted water and cook spaghetti 9 minutes.',
              'Whisk butter and miso with pasta water, then toss with spaghetti and parmesan.',
            ],
          },
        ],
        equipment: ['Large pot', 'Skillet'],
        keywords: ['pasta'],
      },
      pageText: 'Miso Butter Pasta recipe...',
      imageCandidates: [
        `${location.origin}/icons/icon-128.png`,
        `${location.origin}/icons/icon-48.png`,
      ],
    };

    (window as unknown as Record<string, unknown>).__mizeTest = {
      getLastDownload: async () => {
        const last = downloads[downloads.length - 1];
        if (!last) return null;
        return { filename: last.filename, text: await last.promise };
      },
      getCopiedText: () => copiedText,
      getScrapeCalls: () => scrapeCalls,
      wasPromptAborted: () => promptAborted,
      markPromptAborted: () => {
        promptAborted = true;
      },
    };

    (window as unknown as Record<string, unknown>).chrome = {
      windows: {
        getCurrent: async () => ({ id: 1 }),
      },
      tabs: {
        query: async () => [
          {
            id: 10,
            windowId: 1,
            active: true,
            url: scrapedPayload.url,
            title: scrapedPayload.title,
          },
        ],
        onActivated: { addListener: () => {}, removeListener: () => {} },
        onUpdated: { addListener: () => {}, removeListener: () => {} },
      },
      scripting: {
        executeScript: async () => {
          scrapeCalls += 1;
          return [{ frameId: 0, result: scrapedPayload }];
        },
      },
    };

    const aiResponse = JSON.stringify({
      isRecipe: true,
      name: 'Miso Butter Pasta',
      yieldText: '4 servings',
      difficulty: 'easy',
      equipment: ['Large pot', 'Skillet'],
      groups: [
        {
          title: 'Cook Pasta',
          ingredients: ['1 lb spaghetti'],
          procedureLines: ['Boil salted water and cook spaghetti 9 minutes.'],
          activeMinutes: 3,
          inactiveMinutes: 9,
          restMinutes: 0,
        },
        {
          title: 'Miso Butter Sauce',
          ingredients: [
            '4 tbsp unsalted butter',
            '2 tbsp white miso',
            '1/2 cup parmesan',
          ],
          procedureLines: [
            'Whisk butter and miso with pasta water until glossy.',
            'Toss pasta with sauce and parmesan.',
          ],
          activeMinutes: 7,
          inactiveMinutes: 0,
          restMinutes: 0,
        },
      ],
    });

    const makeSession = () => ({
      contextWindow: 4096,
      contextUsage: 300,
      measureContextUsage: async () => 250,
      prompt: async () => aiResponse,
      clone: async () => makeSession(),
      destroy: () => {},
    });

    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: async () => 'available',
      params: async () => ({
        defaultTopK: 3,
        maxTopK: 128,
        defaultTemperature: 1,
        maxTemperature: 2,
      }),
      create: async () => makeSession(),
    };
  });
}

for (const viewport of [
  { width: 320, height: 720 },
  { width: 380, height: 760 },
]) {
  test(`side panel waits for Start, groups, inline-edits, downloads, and opens Sync QR at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize(viewport);
    await installExtensionMocks(page);
    await page.goto('/sidepanel.html');

    // Opens in idle state: single vertically & horizontally centered "Download Recipe" button, zero auto-scrapes
    const startBtn = page
      .getByRole('main')
      .getByRole('button', { name: 'Download Recipe' });
    await expect(startBtn).toBeVisible();
    await expect(page.locator('.status-card')).toHaveCount(0);
    await expect(page.getByRole('banner')).toContainText('kitchen.example.com');

    // Verify centered inside <main>
    const mainBox = await page.getByRole('main').boundingBox();
    const btnBox = await startBtn.boundingBox();
    expect(btnBox!.x + btnBox!.width / 2).toBeCloseTo(
      mainBox!.x + mainBox!.width / 2,
      0,
    );
    expect(btnBox!.y + btnBox!.height / 2).toBeCloseTo(
      mainBox!.y + mainBox!.height / 2,
      0,
    );

    // Header also renders the composite icon button with unique SVG mask ID
    const headerAction = page
      .getByRole('banner')
      .getByRole('button', { name: 'Download Recipe' });
    await expect(headerAction).toBeVisible();
    const maskIds = await page.evaluate(() =>
      Array.from(document.querySelectorAll('mask[id]'), (el) => el.id),
    );
    expect(maskIds.length).toBeGreaterThanOrEqual(2);
    expect(new Set(maskIds).size).toBe(maskIds.length);

    // Switch between all 5 composite icons live with zero layout shift on the main button
    for (const label of [
      'Book + Attach File icon',
      'Book + Content Cut icon',
      'Book + Bookmark (top-left) icon',
      'Book + Bookmark (top-right) icon',
      'Book + Download icon',
    ]) {
      await page.getByRole('button', { name: label }).click();
      await expect(page.getByRole('button', { name: label })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      const afterBox = await startBtn.boundingBox();
      expect(afterBox?.width).toBeCloseTo(btnBox?.width ?? 0, 1);
      expect(afterBox?.y).toBeCloseTo(btnBox?.y ?? 0, 1);
    }

    const callsBeforeStart = await page.evaluate(
      () =>
        (window as unknown as { __mizeTest: { getScrapeCalls: () => number } })
          .__mizeTest.getScrapeCalls(),
    );
    expect(callsBeforeStart).toBe(0);

    // Click Download Recipe to scrape & group
    await startBtn.click();

    const titleInput = page.getByLabel('Title', { exact: true });
    await expect(titleInput).toHaveValue('Miso Butter Pasta');
    const dishImg = page.locator('.photo-img');
    await expect(dishImg).toBeVisible();

    // Header icon button remains visible in editor (no overlay banner)
    await expect(headerAction).toBeVisible();
    await expect(page.locator('.tab-banner')).toHaveCount(0);

    // Zero horizontal overflow at narrow viewport
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // Semantic ARIA landmarks
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Mize' })).toBeVisible();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();

    // Keyboard Tab traversal reaches interactive controls
    await page.keyboard.press('Tab');
    const activeTag = await page.evaluate(() => document.activeElement?.tagName);
    expect(['BUTTON', 'INPUT', 'TEXTAREA']).toContain(activeTag);

    // Layout stability on photo cycle and remove/restore
    const photoFrame = page.locator('.photo-frame');
    const frameBefore = await photoFrame.boundingBox();
    await page.getByRole('button', { name: 'Next photo' }).click();
    await expect(page.locator('.photo-count')).toHaveText('2/2');
    const frameAfterNext = await photoFrame.boundingBox();
    expect(frameAfterNext?.height).toBeCloseTo(frameBefore?.height ?? 0, 1);

    await page.getByRole('button', { name: 'Remove dish photo' }).click();
    const frameAfterRemove = await photoFrame.boundingBox();
    expect(frameAfterRemove?.height).toBeCloseTo(frameBefore?.height ?? 0, 1);
    await page.getByRole('button', { name: 'Restore dish photo' }).click();

    // Inline edit title, yield, and add a new group
    await titleInput.fill('Umami Miso Pasta');
    await page.getByLabel('Yield').fill('6 servings');
    await page.getByRole('button', { name: 'Add step' }).click();
    await page.getByLabel('Step 3 title').fill('Garnish');
    await page.getByLabel('Ingredients').nth(2).fill('2 scallions, sliced');
    await page.getByLabel('Procedure').nth(2).fill('Scatter scallions on top.');

    // Layout stability across Download button click
    const downloadBtn = page.getByRole('button', { name: '.mizerecipe' });
    const dlBefore = await downloadBtn.boundingBox();
    await downloadBtn.click();
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    const dlAfter = await page
      .getByRole('button', { name: 'Saved' })
      .boundingBox();
    expect(dlAfter?.width).toBeCloseTo(dlBefore?.width ?? 0, 1);
    expect(dlAfter?.height).toBeCloseTo(dlBefore?.height ?? 0, 1);

    // Verify downloaded `.mizerecipe` round-trips cleanly
    const downloaded = await page.evaluate(
      () =>
        (
          window as unknown as {
            __mizeTest: {
              getLastDownload: () => Promise<{
                filename: string;
                text: string;
              } | null>;
            };
          }
        ).__mizeTest.getLastDownload(),
    );
    expect(downloaded?.filename).toBe('umami-miso-pasta.mizerecipe');
    const archive = readArchive(downloaded!.text);
    expect(archive.recipes).toHaveLength(1);
    expect(archive.recipes[0].name).toBe('Umami Miso Pasta');
    expect(archive.recipes[0].yield).toEqual({ min: 6, unit: 'servings' });
    expect(archive.recipes[0].groups).toHaveLength(3);
    expect(archive.images).toHaveLength(1);

    // Open Sync QR modal dialog and verify exact QR SVG encoding
    await page.getByRole('button', { name: 'Sync QR' }).click();
    const dialog = page.locator('dialog.sync-dialog');
    await expect(dialog).toBeVisible();
    const qrBox = dialog.locator('.qr-box');
    await expect(qrBox).toBeVisible();
    const codeText = (await dialog.locator('.code-text').textContent()) ?? '';
    const rawCode = normalizeCode(codeText);
    expect(rawCode).toHaveLength(8);
    const expectedUrl = `https://mize.place/sync/${rawCode}`;
    await expect(qrBox).toHaveAttribute('data-sync-url', expectedUrl);

    const actualPath = await dialog
      .locator('.qr-frame svg path')
      .getAttribute('d');
    const expectedMatch = /d="([^"]+)"/.exec(renderQrSvg(expectedUrl));
    expect(actualPath).toBe(expectedMatch?.[1]);

    // Copy code without button shift
    const copyBtn = dialog.getByRole('button', { name: 'Copy sync code' });
    const copyBefore = await copyBtn.boundingBox();
    await copyBtn.click();
    const copiedBtn = dialog.getByRole('button', { name: 'Code copied' });
    await expect(copiedBtn).toBeVisible();
    const copyAfter = await copiedBtn.boundingBox();
    expect(copyAfter?.width).toBeCloseTo(copyBefore?.width ?? 0, 1);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('generation can be aborted via Stop and slow photo switch only shows Preparing on export click', async ({
  page,
}) => {
  await page.setViewportSize({ width: 380, height: 760 });
  await installExtensionMocks(page);

  // Delay the second candidate photo on demand (both <img> preview and background fetch)
  let secondPhotoReleased = false;
  const secondPhotoWaiters: Array<() => void> = [];
  const releaseSecondPhoto = (): void => {
    secondPhotoReleased = true;
    for (const resolve of secondPhotoWaiters.splice(0)) resolve();
  };
  await page.route('**/icons/icon-48.png', async (route) => {
    if (!secondPhotoReleased) {
      await new Promise<void>((resolve) => {
        secondPhotoWaiters.push(resolve);
      });
    }
    await route.continue();
  });

  // First run: slow prompt that listens for AbortSignal
  await page.addInitScript(() => {
    let attempts = 0;
    const realLm = (window as unknown as Record<string, unknown>).LanguageModel as {
      availability: () => Promise<string>;
      params: () => Promise<unknown>;
      create: () => Promise<{
        prompt: (input: string, opts?: { signal?: AbortSignal }) => Promise<string>;
        destroy: () => void;
      }>;
    };
    const origCreate = realLm.create.bind(realLm);
    realLm.create = async () => {
      attempts += 1;
      const base = await origCreate();
      if (attempts === 1) {
        return {
          ...base,
          clone: undefined,
          prompt: (_input: string, opts?: { signal?: AbortSignal }) =>
            new Promise<string>((_resolve, reject) => {
              opts?.signal?.addEventListener('abort', () => {
                (
                  window as unknown as {
                    __mizeTest: { markPromptAborted: () => void };
                  }
                ).__mizeTest.markPromptAborted();
                reject(new DOMException('Aborted', 'AbortError'));
              });
            }),
        };
      }
      return base;
    };
  });

  await page.goto('/sidepanel.html');
  await page.getByRole('main').getByRole('button', { name: 'Download Recipe' }).click();
  await expect(page.getByRole('heading', { name: 'Grouping recipe…' })).toBeVisible();

  // Click Stop -> aborts active Prompt API generation and returns cleanly to idle
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(
    page.getByRole('main').getByRole('button', { name: 'Download Recipe' }),
  ).toBeVisible();
  const aborted = await page.evaluate(
    () =>
      (window as unknown as { __mizeTest: { wasPromptAborted: () => boolean } })
        .__mizeTest.wasPromptAborted(),
  );
  expect(aborted).toBe(true);

  // Second click succeeds into editor
  await page.getByRole('main').getByRole('button', { name: 'Download Recipe' }).click();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(
    'Miso Butter Pasta',
  );

  // Switch to the slow 2nd photo -> export buttons MUST remain enabled while loading in background!
  await page.getByRole('button', { name: 'Next photo' }).click();
  await expect(page.locator('.photo-count')).toHaveText('2/2');
  const syncBtn = page.getByRole('button', { name: 'Sync QR' });
  const dlBtn = page.getByRole('button', { name: '.mizerecipe' });
  await expect(syncBtn).toBeEnabled();
  await expect(dlBtn).toBeEnabled();

  // Clicking Download while photo is still fetching shows "Preparing…" until photo resolves
  await dlBtn.click();
  await expect(page.getByRole('button', { name: 'Preparing…' })).toBeVisible();
  releaseSecondPhoto();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
});

test('inputs, URLs, and model download percentage never inherit OpenType frac or diagonal-fractions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 380, height: 760 });
  await installExtensionMocks(page);
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: async () => 'downloadable',
      create: async (opts?: { monitor?: (m: EventTarget) => void }) => {
        const monitor = new EventTarget();
        opts?.monitor?.(monitor);
        const ev = new Event('downloadprogress') as Event & {
          loaded: number;
          total: number;
        };
        Object.assign(ev, { loaded: 0.26, total: 1 });
        monitor.dispatchEvent(ev);
        await new Promise(() => {});
      },
    };
  });

  await page.goto('/sidepanel.html');
  await page.getByRole('main').getByRole('button', { name: 'Download Recipe' }).click();
  await page.getByRole('button', { name: 'Download model' }).click();

  const pctEl = page.locator('.status-meta');
  await expect(pctEl).toHaveText('26%');

  const downloadStyles = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const pct = getComputedStyle(document.querySelector('.status-meta')!);
    return {
      rootVariant: root.fontVariantNumeric,
      rootFeatures: root.fontFeatureSettings,
      pctVariant: pct.fontVariantNumeric,
      pctFeatures: pct.fontFeatureSettings,
    };
  });

  expect(downloadStyles.rootVariant).not.toContain('diagonal-fractions');
  expect(downloadStyles.rootFeatures).not.toContain('frac');
  expect(downloadStyles.pctVariant).not.toContain('diagonal-fractions');
  expect(downloadStyles.pctFeatures).not.toContain('frac');

  // Verify Yield, Ingredients, and Source URL inputs never receive `frac`
  await page.getByRole('button', { name: 'Stop' }).click();
  await page.getByRole('main').getByRole('button', { name: 'Download Recipe' }).click();
  await page.getByRole('button', { name: 'Import ungrouped' }).click();
  await expect(page.getByLabel('Yield')).toBeVisible();

  const inputStyles = await page.evaluate(() => {
    const yieldEl = getComputedStyle(
      document.getElementById('ext-recipe-yield')!,
    );
    const sourceEl = getComputedStyle(
      document.getElementById('ext-recipe-source')!,
    );
    const ingEl = getComputedStyle(document.querySelector('textarea')!);
    return [yieldEl, sourceEl, ingEl].map((s) => ({
      variant: s.fontVariantNumeric,
      features: s.fontFeatureSettings,
    }));
  });

  for (const s of inputStyles) {
    expect(s.variant).not.toContain('diagonal-fractions');
    expect(s.features).not.toContain('frac');
  }
});

test('built content-extract.js evaluates as a classic script returning ScrapedPage completion value', async ({
  page,
  request,
}) => {
  const res = await request.get('/content-extract.js');
  expect(res.ok()).toBe(true);
  const scriptSource = await res.text();
  expect(scriptSource).not.toMatch(/^\s*(?:import|export)\b/m);

  await page.setContent(`
    <!doctype html>
    <html>
      <head>
        <title>Test Pancakes</title>
        <meta property="og:image" content="https://example.com/pancakes.jpg" />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Recipe",
            "name": "Buttermilk Pancakes",
            "recipeYield": "8 pancakes",
            "recipeIngredient": ["2 cups flour", "2 cups buttermilk"],
            "recipeInstructions": ["Whisk batter and cook on griddle 3 minutes per side."]
          }
        </script>
      </head>
      <body><main><h1>Buttermilk Pancakes</h1></main></body>
    </html>
  `);

  const scraped = await page.evaluate((src) => (0, eval)(src), scriptSource);
  expect(scraped).toMatchObject({
    title: 'Test Pancakes',
    structured: {
      name: 'Buttermilk Pancakes',
      yieldText: '8 pancakes',
      ingredients: ['2 cups flour', '2 cups buttermilk'],
    },
    imageCandidates: ['https://example.com/pancakes.jpg'],
  });
});
