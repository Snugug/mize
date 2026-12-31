/**
 * Active-tab URL validation and `chrome.scripting.executeScript` orchestration.
 */
import { UnsupportedPageError, type ScrapedPage } from '$lib/scrape/types';

const BLOCKED_HOSTS = new Set(['chromewebstore.google.com']);

export function isSupportedPageUrl(url?: string): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (BLOCKED_HOSTS.has(parsed.hostname)) {
    return false;
  }
  if (
    parsed.hostname === 'chrome.google.com' &&
    parsed.pathname.startsWith('/webstore')
  ) {
    return false;
  }
  return true;
}

export async function getActiveTab(
  windowId?: number,
): Promise<chrome.tabs.Tab | null> {
  const query =
    windowId !== undefined
      ? { active: true, windowId }
      : { active: true, currentWindow: true };
  const tabs = await chrome.tabs.query(query);
  return tabs[0] ?? null;
}

function isScrapedPage(val: unknown): val is ScrapedPage {
  if (typeof val !== 'object' || val === null) return false;
  const rec = val as Record<string, unknown>;
  return (
    typeof rec.url === 'string' &&
    typeof rec.pageText === 'string' &&
    Array.isArray(rec.imageCandidates)
  );
}

export async function scrapeActiveTab(
  tabId: number,
  url?: string,
): Promise<ScrapedPage> {
  if (!isSupportedPageUrl(url)) {
    throw new UnsupportedPageError(
      'Open a recipe webpage (http/https) to download it into Mize.',
    );
  }

  let results: chrome.scripting.InjectionResult<unknown>[];
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content-extract.js'],
    });
  } catch {
    throw new UnsupportedPageError(
      'Chrome cannot read this page. Open a regular recipe webpage.',
    );
  }

  const payload = results[0]?.result;
  if (!isScrapedPage(payload)) {
    throw new Error('Could not read recipe content from this page.');
  }

  return payload;
}
