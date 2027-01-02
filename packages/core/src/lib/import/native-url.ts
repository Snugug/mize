/**
 * Native CORS-free URL fetching, persistent-cookie authenticated page capture,
 * remote dish photo fetching, and ScrapedPage -> native LLM structuring helpers.
 */
import { isSafePublicHttpUrl } from '$lib/net/safe-url';
import { isNativeBridgeAvailable } from '$lib/platform/bridge';
import {
  FEATURE_NATIVE_URL_FETCH,
  isFeatureEnabled,
} from '$lib/platform/features';
import { nativeRpc } from '$lib/platform/native-rpc';
import { extractRecipeFromDocument } from '$lib/scrape/dom-extractor';
import type { ScrapedPage, StructuredRecipeHint } from '$lib/scrape/types';
import { base64ToBytes } from '$lib/sync/secret';
import { isAllowedImageMimeType } from '$lib/sync/validate';
import { ImportError } from './errors';
import { mapExtractedToEditorInput } from './mapper';
import { extractRecipeWithPromptApi } from './prompt-api-import';
import type { ImportedRecipeFields } from './schema';

const DEFAULT_MAX_SCRAPED_CHARS = 12_000;
const MIN_UNSTRUCTURED_CHARS = 180;
const MAX_IMAGE_CANDIDATES_TO_TRY = 3;
export const MAX_NATIVE_DISH_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_NATIVE_DISH_PHOTO_BASE64_LEN =
  Math.ceil(MAX_NATIVE_DISH_PHOTO_BYTES / 3) * 4 + 4;

const PAYWALL_PATTERNS = [
  /\b(?:sign in|log in|create an? (?:free )?account)\s+to\s+(?:view|read|continue|access|unlock)/i,
  /\bsubscribe\s+to\s+(?:continue reading|unlock|access this recipe)/i,
  /\bthis\s+(?:recipe|article)\s+is\s+(?:for\s+)?subscribers?\s+only\b/i,
  /\bplease\s+enable\s+javascript\b/i,
];

export function isNativeUrlFetchActive(): boolean {
  return (
    FEATURE_NATIVE_URL_FETCH &&
    isFeatureEnabled('nativeUrlFetch') &&
    isNativeBridgeAvailable()
  );
}

function formatStructuredDigest(
  hint: StructuredRecipeHint,
  url: string,
  title: string,
): string {
  const lines: string[] = [];
  lines.push(`Title: ${hint.name || title || 'Untitled'}`);
  if (url) lines.push(`URL: ${url}`);
  if (hint.yieldText) lines.push(`Yield: ${hint.yieldText}`);
  const times: string[] = [];
  if (hint.prepMinutes) times.push(`Prep ${hint.prepMinutes} min`);
  if (hint.cookMinutes) times.push(`Cook ${hint.cookMinutes} min`);
  if (hint.totalMinutes) times.push(`Total ${hint.totalMinutes} min`);
  if (times.length > 0) lines.push(`Times: ${times.join(', ')}`);
  if (hint.equipment.length > 0) {
    lines.push(`Equipment: ${hint.equipment.join(', ')}`);
  }

  if (hint.ingredients.length > 0) {
    lines.push('\nIngredients:');
    for (const item of hint.ingredients) {
      lines.push(`- ${item}`);
    }
  }

  if (hint.instructions.length > 0) {
    lines.push('\nInstructions:');
    let stepNum = 1;
    for (const sec of hint.instructions) {
      if (sec.section) lines.push(`\n${sec.section}:`);
      for (const step of sec.steps) {
        lines.push(`${stepNum}. ${step}`);
        stepNum += 1;
      }
    }
  }

  return lines.join('\n');
}

export function formatScrapedPageForLlm(
  scraped: ScrapedPage,
  maxChars = DEFAULT_MAX_SCRAPED_CHARS,
): string {
  const hint = scraped.structured;
  const hasFullStructured =
    Boolean(hint) &&
    (hint?.ingredients.length ?? 0) > 0 &&
    (hint?.instructions.some((s) => s.steps.length > 0) ?? false);

  if (hasFullStructured && hint) {
    const digest = formatStructuredDigest(hint, scraped.url, scraped.title);
    return digest.length <= maxChars ? digest : `${digest.slice(0, maxChars - 1)}…`;
  }

  const headerParts: string[] = [];
  if (scraped.title) headerParts.push(`Title: ${scraped.title}`);
  if (scraped.url) headerParts.push(`URL: ${scraped.url}`);
  if (hint) {
    headerParts.push(formatStructuredDigest(hint, scraped.url, scraped.title));
  }

  const prefix = `${headerParts.join('\n')}\n\n`;
  const remaining = Math.max(400, maxChars - prefix.length);
  const body =
    scraped.pageText.length > remaining
      ? `${scraped.pageText.slice(0, remaining - 1)}…`
      : scraped.pageText;
  return `${prefix}${body}`.trim();
}

export function hasUsableRecipeContent(page: ScrapedPage): boolean {
  const hint = page.structured;
  if (
    hint &&
    hint.ingredients.length > 0 &&
    hint.instructions.some((s) => s.steps.length > 0)
  ) {
    return true;
  }
  const text = page.pageText.trim();
  if (text.length < MIN_UNSTRUCTURED_CHARS) return false;
  if (text.length < 1_000 && PAYWALL_PATTERNS.some((re) => re.test(text))) {
    return false;
  }
  return true;
}

function parseHtmlToScrapedPage(html: string, url: string): ScrapedPage | null {
  if (typeof DOMParser === 'undefined') return null;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return extractRecipeFromDocument(doc, url);
  } catch {
    return null;
  }
}

export async function fetchOrCaptureNativeUrl(
  url: string,
  options?: {
    onStage?: (label: string) => void;
    signal?: AbortSignal;
  },
): Promise<{ cancelled: true } | { cancelled: false; page: ScrapedPage }> {
  if (options?.signal?.aborted) {
    throw new ImportError('aborted', 'Import canceled.');
  }
  if (!isSafePublicHttpUrl(url)) {
    throw new ImportError(
      'blocked_url',
      'Only public http(s) recipe URLs are supported.',
    );
  }
  options?.onStage?.('Fetching recipe…');

  let fetchUrlTarget = url.trim();
  let needsInteractiveCapture = false;

  try {
    const fetched = await nativeRpc('net.fetchUrl', { url: fetchUrlTarget });
    if (options?.signal?.aborted) {
      throw new ImportError('aborted', 'Import canceled.');
    }
    if (fetched.finalUrl) {
      if (!isSafePublicHttpUrl(fetched.finalUrl)) {
        throw new ImportError(
          'blocked_url',
          'That link redirected to a blocked or non-public address.',
        );
      }
      fetchUrlTarget = fetched.finalUrl;
    }
    if (fetched.ok && fetched.html && !fetched.needsAuth) {
      const scraped = parseHtmlToScrapedPage(fetched.html, fetchUrlTarget);
      if (scraped && hasUsableRecipeContent(scraped)) {
        return { cancelled: false, page: scraped };
      }
      needsInteractiveCapture = true;
    } else {
      needsInteractiveCapture = true;
    }
  } catch (err) {
    if (err instanceof ImportError) throw err;
    needsInteractiveCapture = true;
  }

  if (needsInteractiveCapture) {
    if (options?.signal?.aborted) {
      throw new ImportError('aborted', 'Import canceled.');
    }
    if (!isSafePublicHttpUrl(fetchUrlTarget)) {
      throw new ImportError(
        'blocked_url',
        'Only public http(s) recipe URLs are supported.',
      );
    }
    options?.onStage?.('Open page to sign in…');
    const captured = await nativeRpc('net.captureAuthenticatedPage', {
      url: fetchUrlTarget,
    });
    if (options?.signal?.aborted) {
      throw new ImportError('aborted', 'Import canceled.');
    }
    if (captured.cancelled) {
      return { cancelled: true };
    }
    return { cancelled: false, page: captured.page };
  }

  return { cancelled: true };
}

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('avif')) return 'avif';
  if (lower.includes('gif')) return 'gif';
  return 'jpg';
}

/**
 * Best-effort CORS-free remote dish photo fetch via `net.fetchImage`.
 * Never throws; returns `undefined` if all candidate images fail.
 */
export async function fetchBestNativeDishPhoto(
  imageCandidates: readonly string[],
): Promise<File | undefined> {
  if (!isNativeBridgeAvailable() || imageCandidates.length === 0) {
    return undefined;
  }
  const safeCandidates = imageCandidates
    .filter((candidate) => isSafePublicHttpUrl(candidate))
    .slice(0, MAX_IMAGE_CANDIDATES_TO_TRY);

  for (const candidate of safeCandidates) {
    try {
      const res = await nativeRpc('net.fetchImage', {
        url: candidate,
        maxBytes: MAX_NATIVE_DISH_PHOTO_BYTES,
      });
      if (!res.ok || !res.base64) continue;
      if (res.base64.length > MAX_NATIVE_DISH_PHOTO_BASE64_LEN) continue;
      if (!isAllowedImageMimeType(res.mimeType)) continue;
      const cleanMime = res.mimeType.split(';')[0].trim().toLowerCase();
      const bytes = base64ToBytes(res.base64);
      if (
        bytes.byteLength === 0 ||
        bytes.byteLength > MAX_NATIVE_DISH_PHOTO_BYTES
      ) {
        continue;
      }
      const ext = extensionForMime(cleanMime);
      return new File([bytes], `dish.${ext}`, { type: cleanMime });
    } catch {
      // Try next candidate
    }
  }
  return undefined;
}

/**
 * Structures a scraped webpage using the on-device LLM and fetches the best
 * candidate dish photo (best-effort). Throws `ImportError` if LLM is unavailable
 * or cannot produce a valid recipe — never falls back to raw unstructured text.
 */
export async function importScrapedPageWithNativeLlm(
  page: ScrapedPage,
  options?: {
    existingEquipment?: string[];
    signal?: AbortSignal;
    onStage?: (label: string) => void;
  },
): Promise<{ fields: ImportedRecipeFields; dishFile?: File }> {
  const formatted = formatScrapedPageForLlm(page);
  if (!formatted) {
    throw new ImportError(
      'not_a_recipe',
      'No recipe found on that page.',
    );
  }

  options?.onStage?.('Reading recipe…');
  const [extracted, dishFile] = await Promise.all([
    extractRecipeWithPromptApi({
      text: formatted,
      existingEquipment: options?.existingEquipment,
      signal: options?.signal,
      onStage: options?.onStage,
    }),
    fetchBestNativeDishPhoto(page.imageCandidates),
  ]);

  const fields = mapExtractedToEditorInput(extracted, page.url);
  if (!fields.source && page.url) {
    fields.source = page.url;
  }
  return { fields, dishFile };
}

export function clearNativeSiteLogins(): Promise<null> {
  return nativeRpc('net.clearSiteLogins', {});
}
