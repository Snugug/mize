/**
 * Pure DOM recipe scraper: JSON-LD -> Microdata -> cleaned readable text + dish image candidates.
 */
import {
  dedupeImageCandidates,
  type ImageCandidateInput,
} from './image-dedupe';
import { pickBestSrcsetUrl } from './srcset';
import {
  cleanHtmlText,
  extractJsonLdRecipe,
  parseIsoDurationMinutes,
  resolveHttpUrl,
  type JsonLdImage,
} from './jsonld';
import type { ScrapedPage, StructuredRecipeHint } from './types';

const MAX_PAGE_TEXT_CHARS = 14000;
const MAX_IMAGE_CANDIDATES = 8;

const NOISE_SELECTORS = [
  'script',
  'style',
  'noscript',
  'svg',
  'iframe',
  'nav',
  'header',
  'footer',
  'aside',
  '[role="navigation"]',
  '[aria-hidden="true"]',
  '#comments',
  '.comments',
  '[class*="comment-list" i]',
  '[class*="newsletter" i]',
  '[class*="sidebar" i]',
].join(', ');

const IMAGE_NOISE_ANCESTOR_SELECTOR = [
  'nav',
  'footer',
  'aside',
  '[role="navigation"]',
  '[aria-hidden="true"]',
  '#comments',
  '.comments',
  '[class*="comment-list" i]',
  '[class*="newsletter" i]',
  '[class*="sidebar" i]',
  '[class*="related" i]',
].join(', ');

const BAD_IMAGE_RE =
  /(?:avatar|gravatar|logo|icon|sprite|badge|emoji|pixel|tracking|spacer|placeholder|spinner|loading|\.svg(?:\?|$))/i;

function readMicrodataProp(root: Element, prop: string): string | undefined {
  const el = root.querySelector(`[itemprop="${prop}"]`);
  if (!el) return undefined;
  const val =
    el.getAttribute('content') ??
    el.getAttribute('datetime') ??
    el.textContent ??
    '';
  const clean = cleanHtmlText(val);
  return clean || undefined;
}

function readMicrodataList(root: Element, selectors: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const sel of selectors) {
    for (const el of root.querySelectorAll(sel)) {
      const raw = el.getAttribute('content') ?? el.textContent ?? '';
      const clean = cleanHtmlText(raw);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
  }
  return out;
}

function extractMicrodataRecipe(
  doc: Document,
  pageUrl: string,
): { hint: StructuredRecipeHint | null; images: string[] } {
  const root = doc.querySelector('[itemtype*="schema.org/Recipe" i]');
  if (!root) return { hint: null, images: [] };

  const ingredients = readMicrodataList(root, [
    '[itemprop="recipeIngredient"]',
    '[itemprop="ingredients"]',
  ]);
  const steps = readMicrodataList(root, ['[itemprop="recipeInstructions"]']);

  const images: string[] = [];
  for (const el of root.querySelectorAll('[itemprop="image"]')) {
    const src =
      el.getAttribute('content') ??
      el.getAttribute('src') ??
      el.getAttribute('data-src') ??
      '';
    const resolved = resolveHttpUrl(src, pageUrl);
    if (resolved) images.push(resolved);
  }

  const hint: StructuredRecipeHint = {
    name: readMicrodataProp(root, 'name'),
    author: readMicrodataProp(root, 'author'),
    description: readMicrodataProp(root, 'description'),
    yieldText: readMicrodataProp(root, 'recipeYield'),
    prepMinutes: parseIsoDurationMinutes(readMicrodataProp(root, 'prepTime')),
    cookMinutes: parseIsoDurationMinutes(readMicrodataProp(root, 'cookTime')),
    totalMinutes: parseIsoDurationMinutes(readMicrodataProp(root, 'totalTime')),
    ingredients,
    instructions: steps.length > 0 ? [{ steps }] : [],
    equipment: readMicrodataList(root, ['[itemprop="tool"]']),
    keywords: [],
  };

  if (
    !hint.name &&
    hint.ingredients.length === 0 &&
    hint.instructions.length === 0
  ) {
    return { hint: null, images: [] };
  }

  return { hint, images };
}

const BLOCK_TAG_SELECTOR =
  'h1, h2, h3, h4, h5, h6, p, div, li, tr, br, section, article, blockquote, dt, dd';

function firstNonEmpty(...values: Array<string | null | undefined>): string | null {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function collectImageCandidates(
  doc: Document,
  pageUrl: string,
  prioritized: JsonLdImage[],
): string[] {
  const rawCandidates: ImageCandidateInput[] = [];

  const pushCandidate = (
    raw: string | null | undefined,
    source: ImageCandidateInput['source'],
    checkHeuristics = false,
    width?: number,
    height?: number,
  ): void => {
    if (!raw) return;
    const resolved = resolveHttpUrl(raw, pageUrl);
    if (!resolved) return;
    if (/\.svg(?:\?|$)/i.test(resolved)) return;
    if (checkHeuristics && BAD_IMAGE_RE.test(resolved)) return;
    rawCandidates.push({
      url: resolved,
      source,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    });
  };

  for (const item of prioritized) {
    pushCandidate(item.url, 'jsonld', false, item.width, item.height);
  }

  for (const sel of [
    'meta[property="og:image"]',
    'meta[property="og:image:secure_url"]',
    'meta[name="twitter:image"]',
  ]) {
    pushCandidate(doc.querySelector(sel)?.getAttribute('content'), 'meta', true);
  }

  const scope =
    doc.querySelector('article') ?? doc.querySelector('main') ?? doc.body;
  if (scope) {
    const scored: Array<{
      url: string;
      area: number;
      width: number;
      height: number;
    }> = [];
    for (const img of scope.querySelectorAll('img')) {
      if (img.closest(IMAGE_NOISE_ANCESTOR_SELECTOR)) continue;
      const clsAndAlt = `${img.className} ${img.getAttribute('alt') ?? ''}`;
      if (BAD_IMAGE_RE.test(clsAndAlt)) continue;

      const bestSrcset = pickBestSrcsetUrl(
        firstNonEmpty(
          img.getAttribute('data-lazy-srcset'),
          img.getAttribute('data-srcset'),
          img.getAttribute('srcset'),
        ),
      );
      const rawSrc = firstNonEmpty(
        bestSrcset?.url,
        img.getAttribute('data-lazy-src'),
        img.getAttribute('data-src'),
        img.currentSrc,
        img.getAttribute('src'),
      );
      if (!rawSrc) continue;
      const resolved = resolveHttpUrl(rawSrc, pageUrl);
      if (!resolved || BAD_IMAGE_RE.test(resolved)) continue;

      const attrW = Number(img.getAttribute('width') ?? 0);
      const attrH = Number(img.getAttribute('height') ?? 0);
      const width = img.naturalWidth || attrW;
      const height = img.naturalHeight || attrH;
      if (width < 300 || height < 200) continue;

      scored.push({
        url: resolved,
        area: width * height,
        width: Math.max(width, bestSrcset?.width ?? 0),
        height,
      });
    }
    scored.sort((a, b) => b.area - a.area);
    for (const item of scored) {
      pushCandidate(item.url, 'dom', false, item.width, item.height);
    }
  }

  return dedupeImageCandidates(rawCandidates, MAX_IMAGE_CANDIDATES);
}

function extractReadableText(doc: Document): string {
  const source =
    doc.querySelector('article') ?? doc.querySelector('main') ?? doc.body;
  if (!source) return '';

  const clone = source.cloneNode(true) as Element;
  for (const noise of clone.querySelectorAll(NOISE_SELECTORS)) {
    noise.remove();
  }
  // Preserve block boundaries on detached clones (minified HTML lacks inter-tag newlines)
  for (const block of clone.querySelectorAll(BLOCK_TAG_SELECTOR)) {
    block.before(doc.createTextNode('\n'));
    block.after(doc.createTextNode('\n'));
  }

  const raw = clone.textContent || '';
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');

  return cleaned.slice(0, MAX_PAGE_TEXT_CHARS);
}

export function extractRecipeFromDocument(
  doc: Document,
  pageUrl: string,
): ScrapedPage {
  let originHost = '';
  try {
    originHost = new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    originHost = '';
  }

  const jsonLdScripts = Array.from(
    doc.querySelectorAll('script[type="application/ld+json"]'),
    (el) => el.textContent ?? '',
  );
  const fromJsonLd = extractJsonLdRecipe(jsonLdScripts, pageUrl);
  const fromMicrodata = fromJsonLd.hint
    ? { hint: null, images: [] }
    : extractMicrodataRecipe(doc, pageUrl);

  const structured = fromJsonLd.hint ?? fromMicrodata.hint;
  const prioritizedImages: JsonLdImage[] = [
    ...fromJsonLd.imageMeta,
    ...fromMicrodata.images.map((url) => ({ url })),
  ];
  const imageCandidates = collectImageCandidates(
    doc,
    pageUrl,
    prioritizedImages,
  );

  return {
    url: pageUrl,
    title: cleanHtmlText(doc.title ?? ''),
    originHost,
    structured,
    pageText: extractReadableText(doc),
    imageCandidates,
  };
}
