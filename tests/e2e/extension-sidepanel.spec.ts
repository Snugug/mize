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

    // Capture downloaded `.mizerecipe` blobs and clipboard writes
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

    (window as unknown as Record<string, unknown>).__mizeTest = {
      getLastDownload: async () => {
        const last = downloads[downloads.length - 1];
        if (!last) return null;
        return { filename: last.filename, text: await last.promise };
      },
      getCopiedText: () => copiedText,
    };

    const storageData: Record<string, unknown> = {};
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
        executeScript: async () => [{ frameId: 0, result: scrapedPayload }],
      },
      storage: {
        local: {
          get: async () => ({ ...storageData }),
          set: async (items: Record<string, unknown>) => {
            Object.assign(storageData, items);
          },
          remove: async (keys: string | string[]) => {
            for (const k of Array.isArray(keys) ? keys : [keys]) {
              delete storageData[k];
            }
          },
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
  test(`side panel scrapes, groups, inline-edits, downloads, and opens Sync QR at ${viewport.width}x${viewport.height}`, async ({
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

    // Wait for editor + verified blob dish photo
    const titleInput = page.getByLabel('Title', { exact: true });
    await expect(titleInput).toHaveValue('Miso Butter Pasta');
    const dishImg = page.locator('.photo-img');
    await expect(dishImg).toBeVisible();
    await expect(dishImg).toHaveAttribute('src', /^blob:/);

    // Zero horizontal overflow at narrow viewport
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // Semantic ARIA landmarks & H1 heading present
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Mize' })).toBeVisible();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();

    // Settings popover opens as overlay with zero shift on <main>, input width, or drawer height
    const mainBoxBefore = await page.getByRole('main').boundingBox();
    await page.getByRole('button', { name: 'Sync settings' }).click();
    const originInput = page.getByLabel('Mize URL', { exact: true });
    await expect(originInput).toBeVisible();
    const mainBoxWithSettings = await page.getByRole('main').boundingBox();
    expect(mainBoxWithSettings?.y).toBeCloseTo(mainBoxBefore?.y ?? 0, 1);

    const inputWidthBefore = (await originInput.boundingBox())?.width ?? 0;
    const popoverHeightBefore =
      (await page.locator('#ext-settings-panel').boundingBox())?.height ?? 0;
    await originInput.fill('http://example.com');
    const inputWidthTyping = (await originInput.boundingBox())?.width ?? 0;
    expect(inputWidthTyping).toBeCloseTo(inputWidthBefore, 1);

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.settings-err')).toContainText('https://');
    const popoverHeightError =
      (await page.locator('#ext-settings-panel').boundingBox())?.height ?? 0;
    expect(popoverHeightError).toBeCloseTo(popoverHeightBefore, 1);

    await page.getByRole('button', { name: 'Sync settings' }).click();
    await expect(originInput).toBeHidden();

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

    // Layout stability across Download button click (label swap .mizerecipe -> Saved)
    const downloadBtn = page.getByRole('button', { name: '.mizerecipe' });
    const dlBefore = await downloadBtn.boundingBox();
    await downloadBtn.click();
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    const dlAfter = await page.getByRole('button', { name: 'Saved' }).boundingBox();
    expect(dlAfter?.width).toBeCloseTo(dlBefore?.width ?? 0, 1);
    expect(dlAfter?.height).toBeCloseTo(dlBefore?.height ?? 0, 1);

    // Verify downloaded `.mizerecipe` round-trips cleanly through Mize's readArchive
    const downloaded = await page.evaluate(
      () =>
        (
          window as unknown as {
            __mizeTest: {
              getLastDownload: () => Promise<{ filename: string; text: string } | null>;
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

    // Open Sync QR modal dialog and verify exact QR SVG encoding for https://mize.place/sync/<CODE>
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

    const actualPath = await dialog.locator('.qr-frame svg path').getAttribute('d');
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

    // Escape closes dialog
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Zero console/runtime errors
    expect(errors).toEqual([]);
  });
}

test('model download percentage disables frac locally while keeping global fractions intact', async ({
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
        // Keep download pending so progress UI stays visible for inspection
        await new Promise(() => {});
      },
    };
  });

  await page.goto('/sidepanel.html');
  await page.getByRole('button', { name: 'Download model' }).click();

  const pctEl = page.locator('.progress-pct');
  await expect(pctEl).toHaveText('26%');

  const styles = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const pct = getComputedStyle(document.querySelector('.progress-pct')!);
    return {
      rootFeatures: root.fontFeatureSettings,
      pctVariant: pct.fontVariantNumeric,
      pctFeatures: pct.fontFeatureSettings,
    };
  });

  expect(styles.rootFeatures).toContain('"frac"');
  expect(styles.pctVariant).not.toContain('diagonal-fractions');
  expect(styles.pctFeatures).toContain('"frac" 0');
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

  // Evaluate classic script via indirect eval to test completion value directly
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
