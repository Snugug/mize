import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isSupportedPageUrl,
  scrapeActiveTab,
} from '../../../extension/src/scrape/tab-scraper';
import { UnsupportedPageError } from '../../../extension/src/scrape/types';

describe('isSupportedPageUrl', () => {
  it('allows normal http and https pages', () => {
    expect(isSupportedPageUrl('https://cooking.nytimes.com/recipes/123')).toBe(
      true,
    );
    expect(isSupportedPageUrl('http://localhost:5173/recipe')).toBe(true);
  });

  it('rejects browser-internal, file, and Chrome Web Store URLs', () => {
    expect(isSupportedPageUrl(undefined)).toBe(false);
    expect(isSupportedPageUrl('chrome://extensions')).toBe(false);
    expect(isSupportedPageUrl('chrome-extension://abc/sidepanel.html')).toBe(
      false,
    );
    expect(isSupportedPageUrl('file:///tmp/recipe.html')).toBe(false);
    expect(isSupportedPageUrl('about:blank')).toBe(false);
    expect(
      isSupportedPageUrl('https://chromewebstore.google.com/detail/xyz'),
    ).toBe(false);
    expect(
      isSupportedPageUrl('https://chrome.google.com/webstore/detail/xyz'),
    ).toBe(false);
  });
});

describe('scrapeActiveTab', () => {
  const originalChrome = globalThis.chrome;

  afterEach(() => {
    globalThis.chrome = originalChrome;
  });

  it('rejects unsupported URLs without calling chrome.scripting', async () => {
    const executeScript = vi.fn();
    globalThis.chrome = {
      scripting: { executeScript },
    } as unknown as typeof chrome;

    await expect(
      scrapeActiveTab(1, 'chrome://settings'),
    ).rejects.toBeInstanceOf(UnsupportedPageError);
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('maps chrome.scripting.executeScript permission rejections to UnsupportedPageError', async () => {
    globalThis.chrome = {
      scripting: {
        executeScript: vi
          .fn()
          .mockRejectedValue(new Error('Cannot access contents of the page')),
      },
    } as unknown as typeof chrome;

    await expect(
      scrapeActiveTab(7, 'https://example.com/blocked.pdf'),
    ).rejects.toBeInstanceOf(UnsupportedPageError);
  });
});
