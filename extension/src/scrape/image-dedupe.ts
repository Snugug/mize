/**
 * Image candidate canonicalization and cross-source deduplication so multiple
 * CMS/CDN crops, sizes, and formats of the same photo collapse to one best cut.
 */

export interface ImageCandidateInput {
  url: string;
  source: 'jsonld' | 'meta' | 'dom';
  width?: number;
  height?: number;
}

const IMAGE_EXT_RE = /(?:\.(?:jpe?g|png|webp|avif|gif|heic))+$/i;

const IDENTITY_QUERY_KEYS = new Set([
  'id',
  'img',
  'image',
  'file',
  'filename',
  'asset',
  'media',
  'photo',
  'key',
  'pid',
  'src',
]);

const GENERIC_ENDPOINT_RE =
  /\/(?:image|img|photo|media|asset|file|download|view|get|proxy)\/?$/i;

const NYT_RENDITION_RE =
  /[-_](?:superJumbo|jumbo|master\d+|articleLarge|articleInline|threeByTwo\w+|mediumThreeByTwo\w+|square\d+|videoSixteenByNine\w+|facebookJumbo|hpLarge|thumbLarge|thumbStandard|watch\d+|blog\d+|popup|sfSpan|tmagArticle|tmagSF)$/i;

const STEM_CROP_SUFFIX_RE =
  /(?:[-_](?:\d{2,5}x\d{1,5}|\d{2,5}w|\d{1,2}x\d{1,2}|16-9|4-3|3-2|2-3|1-1|scaled|e\d{10,}|cropped|thumb|thumbnail|square|landscape|portrait|small|medium|large|grande|compact|master|pico)|@\d(?:\.\d+)?x)$/i;

const TRANSFORM_SEGMENT_RE =
  /^(?:\d{1,2}:\d{1,2}|\d{1,2}x\d{1,2}|\d{2,5}x\d{1,5}|v\d{6,}|master|pass|auto|filters:.*|(?:(?:[a-z]{1,4}_[^,/]+|(?:width|height|fit|quality|format|dpr|crop|gravity|sharpen|auto)=[^,/]+),?)+)$/i;

function tryUnwrapProxy(parsed: URL): URL | null {
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname;

  // Next.js / Vercel image optimizer: /_next/image?url=...
  if (path === '/_next/image' || path.endsWith('/_next/image')) {
    const inner = parsed.searchParams.get('url');
    if (inner) {
      try {
        return new URL(inner, parsed.origin);
      } catch {
        return null;
      }
    }
  }

  // WordPress Jetpack Photon: i0.wp.com/example.com/path/img.jpg
  if (/^i[0-3]\.wp\.com$/i.test(host)) {
    const trimmed = path.replace(/^\/+/, '');
    if (trimmed.includes('/')) {
      try {
        return new URL(`https://${trimmed}`);
      } catch {
        return null;
      }
    }
  }

  // Cloudflare Image Resizing: /cdn-cgi/image/<options>/<rest>
  const cfMatch = /^\/cdn-cgi\/image\/[^/]+\/(.+)$/i.exec(path);
  if (cfMatch) {
    const rest = cfMatch[1];
    try {
      return /^https?:\/\//i.test(rest)
        ? new URL(rest)
        : new URL(`/${rest}`, parsed.origin);
    } catch {
      return null;
    }
  }

  // Substack CDN / ShortPixel / generic proxy embedding an inner http(s) URL in path
  const embeddedMatch = /\/(https?:\/\/.+)$/i.exec(path);
  if (embeddedMatch) {
    try {
      return new URL(decodeURIComponent(embeddedMatch[1]));
    } catch {
      return null;
    }
  }
  const encodedMatch = /\/(https?%3A%2F%2F.+)$/i.exec(path);
  if (encodedMatch) {
    try {
      return new URL(decodeURIComponent(encodedMatch[1]));
    } catch {
      return null;
    }
  }

  return null;
}

function normalizePath(host: string, rawPath: string): string {
  let path = rawPath;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep raw path when percent-encoding is malformed
  }

  // Food Network / Discovery renditions: /FN_Pasta.jpg.rend.hgtvcom.1280.960.suffix/...
  path = path.replace(/\.rend\..*$/i, '');

  // Condé Nast assets: /photos/<id>/<crop>/<transforms>/<file>
  const condeMatch = /^\/photos\/([a-z0-9_-]{8,})\//i.exec(path);
  if (condeMatch) {
    return `${host}/photos/${condeMatch[1].toLowerCase()}`;
  }

  // Dotdash Meredith Thumbor: /thmb/<sig>/<dims>/<filters...>/<asset>
  const thmbMatch = /^\/thmb\/[^/]+\/(.+)$/i.exec(path);
  if (thmbMatch) {
    const parts = thmbMatch[1].split('/').filter(Boolean);
    const tail = parts[parts.length - 1] ?? thmbMatch[1];
    const cleanTail = tail.includes('__')
      ? tail.slice(tail.lastIndexOf('__') + 2)
      : tail;
    path = `/${cleanTail}`;
  }

  const rawSegments = path.split('/').filter(Boolean);
  const kept: string[] = [];

  for (let i = 0; i < rawSegments.length; i += 1) {
    const seg = rawSegments[i];
    const isLast = i === rawSegments.length - 1;
    if (!isLast && TRANSFORM_SEGMENT_RE.test(seg)) continue;
    kept.push(seg);
  }

  if (kept.length > 0) {
    let stem = kept[kept.length - 1].replace(IMAGE_EXT_RE, '');
    stem = stem.replace(NYT_RENDITION_RE, '');
    let prev = '';
    while (stem !== prev) {
      prev = stem;
      stem = stem.replace(STEM_CROP_SUFFIX_RE, '');
    }
    kept[kept.length - 1] = stem || kept[kept.length - 1];
  }

  return `${host}/${kept.join('/').toLowerCase()}`;
}

/**
 * Compute a stable photo identity key so resize/crop/format variants of the same
 * photograph produce the same key while distinct photos stay distinct.
 */
export function canonicalImageKey(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return rawUrl.trim().toLowerCase();
  }

  for (let depth = 0; depth < 3; depth += 1) {
    const unwrapped = tryUnwrapProxy(parsed);
    if (!unwrapped) break;
    parsed = unwrapped;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const baseKey = normalizePath(host, parsed.pathname);

  if (GENERIC_ENDPOINT_RE.test(parsed.pathname)) {
    const idPairs: string[] = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      if (IDENTITY_QUERY_KEYS.has(k.toLowerCase()) && v.trim()) {
        idPairs.push(`${k.toLowerCase()}=${v.trim().toLowerCase()}`);
      }
    }
    if (idPairs.length > 0) {
      idPairs.sort();
      return `${baseKey}?${idPairs.join('&')}`;
    }
  }

  return baseKey;
}

interface UrlCropHints {
  width: number;
  height: number;
  isExplicitCrop: boolean;
  isResizedVariant: boolean;
  aspectHint: 'landscape' | 'square' | 'portrait' | null;
}

function extractUrlCropHints(rawUrl: string): UrlCropHints {
  let width = 0;
  let height = 0;
  let isExplicitCrop = false;
  let isResizedVariant = false;
  let aspectHint: UrlCropHints['aspectHint'] = null;

  let parsed: URL | null = null;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { width, height, isExplicitCrop, isResizedVariant, aspectHint };
  }

  const sp = parsed.searchParams;
  const qW = Number(sp.get('w') ?? sp.get('width') ?? 0);
  const qH = Number(sp.get('h') ?? sp.get('height') ?? 0);
  if (qW > 0) {
    width = qW;
    isResizedVariant = true;
  }
  if (qH > 0) {
    height = qH;
    isResizedVariant = true;
  }

  const resize = sp.get('resize') ?? sp.get('fit') ?? '';
  const resizeMatch = /(\d{2,5})\s*[,x:]\s*(\d{2,5}|\*)/i.exec(resize);
  if (resizeMatch) {
    width = Math.max(width, Number(resizeMatch[1]));
    if (resizeMatch[2] !== '*') {
      height = Math.max(height, Number(resizeMatch[2]));
    }
    isResizedVariant = true;
  }
  if (sp.has('crop') || /crop|fill/i.test(sp.get('fit') ?? '')) {
    isExplicitCrop = true;
  }

  const path = parsed.pathname;
  const dimMatch = /(?:[-_/]|^)(\d{3,5})x(\d{1,5})(?:[-_/.]|$)/i.exec(path);
  if (dimMatch) {
    width = Math.max(width, Number(dimMatch[1]));
    const parsedH = Number(dimMatch[2]);
    if (parsedH > 0) height = Math.max(height, parsedH);
    isResizedVariant = true;
  }
  const wParamMatch = /(?:^|[,/])(?:w_|width=)(\d{3,5})\b/i.exec(path);
  if (wParamMatch) {
    width = Math.max(width, Number(wParamMatch[1]));
    isResizedVariant = true;
  }
  const hParamMatch = /(?:^|[,/])(?:h_|height=)(\d{3,5})\b/i.exec(path);
  if (hParamMatch) {
    height = Math.max(height, Number(hParamMatch[1]));
    isResizedVariant = true;
  }

  if (/c_(?:fill|crop|thumb)|\/(?:1:1|4:3|16:9)\//i.test(path)) {
    isExplicitCrop = true;
  }
  if (/(?:^|[-_/])(?:16[:x-]9|4[:x-]3|3[:x-]2|threeByTwo|videoSixteenByNine|landscape)/i.test(path)) {
    aspectHint = 'landscape';
    isExplicitCrop = true;
  } else if (/(?:^|[-_/])(?:1[:x-]1|square\d*)/i.test(path)) {
    aspectHint = 'square';
    isExplicitCrop = true;
  } else if (/(?:^|[-_/])(?:2[:x-]3|portrait)/i.test(path)) {
    aspectHint = 'portrait';
    isExplicitCrop = true;
  }

  return { width, height, isExplicitCrop, isResizedVariant, aspectHint };
}

function scoreVariant(item: ImageCandidateInput): number {
  const hints = extractUrlCropHints(item.url);
  const width = item.width || hints.width || 0;
  const height = item.height || hints.height || 0;

  let score = 0;

  // Strongly prefer uncropped, unscaled originals over resized/cropped derivatives
  if (!hints.isExplicitCrop && !hints.isResizedVariant && (width === 0 || width >= 700)) {
    score += 750;
  } else if (!hints.isExplicitCrop && (width === 0 || width >= 700)) {
    score += 300;
  }

  if (width > 0) {
    score += Math.min(width, 2000) / 5;
  }

  if (width > 0 && height > 0) {
    const ratio = width / height;
    if (ratio >= 1.15 && ratio <= 1.85) score += 120;
    else if (ratio >= 0.9 && ratio < 1.15) score += 20;
    else if (ratio < 0.7 || ratio > 2.2) score -= 80;
  } else if (hints.aspectHint === 'landscape') {
    score += 90;
  } else if (hints.aspectHint === 'square') {
    score -= 40;
  }

  if (width > 0 && width < 550) score -= 200;
  if (height > 0 && height < 350) score -= 150;
  if (item.source === 'meta') score -= 20;
  if (/\.gif(?:\?|$)/i.test(item.url)) score -= 10;

  return score;
}

/**
 * Deduplicate image candidates by canonical photo identity, preserving first-seen
 * order while keeping the highest-quality, least-cropped URL for each photo.
 */
export function dedupeImageCandidates(
  candidates: ImageCandidateInput[],
  maxCount: number,
): string[] {
  const order: string[] = [];
  const bestByKey = new Map<string, { url: string; score: number }>();

  for (const candidate of candidates) {
    const key = canonicalImageKey(candidate.url);
    const score = scoreVariant(candidate);
    const existing = bestByKey.get(key);
    if (!existing) {
      if (order.length >= maxCount) continue;
      order.push(key);
      bestByKey.set(key, { url: candidate.url, score });
    } else if (score > existing.score) {
      bestByKey.set(key, { url: candidate.url, score });
    }
  }

  return order.map((key) => bestByKey.get(key)!.url);
}
