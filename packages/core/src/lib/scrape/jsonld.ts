/**
 * Schema.org JSON-LD Recipe parser supporting @graph, @id image refs, HowToSection/HowToStep,
 * ISO-8601 durations (including days and fractional values), and inert DOMParser text sanitization.
 */
import { isSafePublicHttpUrl } from '../net/safe-url';
import type { InstructionSection, StructuredRecipeHint } from './types';

type JsonRecord = Record<string, unknown>;

const ISO_DURATION_RE =
  /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Strip inline HTML tags and decode HTML entities safely via inert DOMParser.
 */
export function cleanHtmlText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let text = trimmed;
  if (typeof DOMParser !== 'undefined' && /[<&]/.test(trimmed)) {
    const parsed = new DOMParser().parseFromString(trimmed, 'text/html');
    text = parsed.body?.textContent ?? trimmed;
  }
  return text.replace(/\s+/g, ' ').trim();
}

export function resolveHttpUrl(raw: string, baseUrl: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (!isSafePublicHttpUrl(resolved.href)) {
      return null;
    }
    return resolved.href;
  } catch {
    return null;
  }
}

export function parseIsoDurationMinutes(raw?: string): number | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const match = ISO_DURATION_RE.exec(raw.trim());
  if (!match) return undefined;
  const days = match[1] ? Number(match[1]) : 0;
  const hours = match[2] ? Number(match[2]) : 0;
  const minutes = match[3] ? Number(match[3]) : 0;
  const seconds = match[4] ? Number(match[4]) : 0;
  const total = days * 1440 + hours * 60 + minutes + seconds / 60;
  if (!Number.isFinite(total) || total <= 0) return undefined;
  return Math.max(1, Math.round(total));
}

function hasRecipeType(node: JsonRecord): boolean {
  const rawType = node['@type'];
  const types = Array.isArray(rawType) ? rawType : [rawType];
  return types.some(
    (entry) =>
      typeof entry === 'string' &&
      /(?:^|[/:])recipe$/i.test(entry.trim()),
  );
}

function indexNodes(
  value: unknown,
  byId: Map<string, JsonRecord>,
  recipes: JsonRecord[],
): void {
  if (Array.isArray(value)) {
    for (const item of value) indexNodes(item, byId, recipes);
    return;
  }
  if (!isRecord(value)) return;

  if (typeof value['@id'] === 'string' && value['@id'].trim()) {
    byId.set(value['@id'].trim(), value);
  }
  if (hasRecipeType(value)) {
    recipes.push(value);
  }
  if (Array.isArray(value['@graph'])) {
    indexNodes(value['@graph'], byId, recipes);
  }
  if (value.mainEntity) {
    indexNodes(value.mainEntity, byId, recipes);
  }
}

function readFirstString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const clean = cleanHtmlText(value);
    return clean || undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = readFirstString(item);
      if (found) return found;
    }
  }
  if (isRecord(value)) {
    return readFirstString(value.name ?? value.text ?? value.value);
  }
  return undefined;
}

function readStringList(value: unknown): string[] {
  if (typeof value === 'string') {
    return value
      .split(/\r?\n/)
      .map(cleanHtmlText)
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      const text = readFirstString(item);
      if (text) out.push(text);
    }
    return out;
  }
  const single = readFirstString(value);
  return single ? [single] : [];
}

function readInstructions(value: unknown): InstructionSection[] {
  const sections: InstructionSection[] = [];
  const looseSteps: string[] = [];

  const flushLoose = (): void => {
    if (looseSteps.length > 0) {
      sections.push({ steps: [...looseSteps] });
      looseSteps.length = 0;
    }
  };

  const visit = (node: unknown): void => {
    if (typeof node === 'string') {
      for (const line of node.split(/\r?\n/)) {
        const clean = cleanHtmlText(line);
        if (clean) looseSteps.push(clean);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!isRecord(node)) return;

    const rawType = Array.isArray(node['@type'])
      ? node['@type'].join(' ')
      : String(node['@type'] ?? '');

    if (/howtosection/i.test(rawType) || Array.isArray(node.itemListElement)) {
      const sectionName = readFirstString(node.name);
      const childSteps: string[] = [];
      const collectSteps = (entry: unknown): void => {
        if (typeof entry === 'string') {
          const clean = cleanHtmlText(entry);
          if (clean) childSteps.push(clean);
        } else if (Array.isArray(entry)) {
          for (const sub of entry) collectSteps(sub);
        } else if (isRecord(entry)) {
          if (entry.itemListElement) {
            collectSteps(entry.itemListElement);
          } else {
            const stepText = readFirstString(entry.text ?? entry.name);
            if (stepText) childSteps.push(stepText);
          }
        }
      };
      collectSteps(node.itemListElement);
      if (childSteps.length > 0) {
        flushLoose();
        sections.push({
          ...(sectionName ? { section: sectionName } : {}),
          steps: childSteps,
        });
      }
      return;
    }

    const stepText = readFirstString(node.text ?? node.name);
    if (stepText) looseSteps.push(stepText);
  };

  visit(value);
  flushLoose();
  return sections;
}

export interface JsonLdImage {
  url: string;
  width?: number;
  height?: number;
}

function parsePixelDim(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === 'string') {
    const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(value);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > 0) return Math.round(n);
    }
  }
  if (isRecord(value)) {
    return parsePixelDim(value.value);
  }
  return undefined;
}

function readImageEntries(
  value: unknown,
  byId: Map<string, JsonRecord>,
  pageUrl: string,
  seen = new Set<unknown>(),
): JsonLdImage[] {
  if (!value || seen.has(value)) return [];
  if (typeof value === 'string') {
    const resolved = resolveHttpUrl(value, pageUrl);
    return resolved ? [{ url: resolved }] : [];
  }
  if (Array.isArray(value)) {
    const out: JsonLdImage[] = [];
    for (const item of value) {
      out.push(...readImageEntries(item, byId, pageUrl, seen));
    }
    return out;
  }
  if (!isRecord(value)) return [];
  seen.add(value);

  const width = parsePixelDim(value.width);
  const height = parsePixelDim(value.height);
  const entries: JsonLdImage[] = [];
  for (const field of [value.url, value.contentUrl]) {
    if (typeof field === 'string') {
      const resolved = resolveHttpUrl(field, pageUrl);
      if (resolved) {
        entries.push({
          url: resolved,
          ...(width ? { width } : {}),
          ...(height ? { height } : {}),
        });
      }
    }
  }
  if (entries.length === 0 && typeof value['@id'] === 'string') {
    const target = byId.get(value['@id'].trim());
    if (target && target !== value) {
      entries.push(...readImageEntries(target, byId, pageUrl, seen));
    }
  }
  return entries;
}

export function extractJsonLdRecipe(
  rawScripts: string[],
  pageUrl: string,
): {
  hint: StructuredRecipeHint | null;
  images: string[];
  imageMeta: JsonLdImage[];
} {
  const byId = new Map<string, JsonRecord>();
  const recipes: JsonRecord[] = [];

  for (const raw of rawScripts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      indexNodes(parsed, byId, recipes);
    } catch {
      // Ignore malformed JSON-LD blocks without aborting valid siblings
    }
  }

  if (recipes.length === 0) {
    return { hint: null, images: [], imageMeta: [] };
  }

  // Prefer the recipe node with the richest ingredient/instruction payload
  const best = recipes.reduce((prev, curr) => {
    const score = (r: JsonRecord): number =>
      readStringList(r.recipeIngredient ?? r.ingredients).length * 2 +
      readInstructions(r.recipeInstructions).reduce(
        (sum, s) => sum + s.steps.length,
        0,
      );
    return score(curr) > score(prev) ? curr : prev;
  });

  const seenUrls = new Set<string>();
  const imageMeta: JsonLdImage[] = [];
  for (const entry of readImageEntries(best.image, byId, pageUrl)) {
    if (seenUrls.has(entry.url)) continue;
    seenUrls.add(entry.url);
    imageMeta.push(entry);
  }
  const images = imageMeta.map((e) => e.url);
  const keywordsRaw = best.keywords;
  const keywords =
    typeof keywordsRaw === 'string'
      ? keywordsRaw
          .split(',')
          .map(cleanHtmlText)
          .filter(Boolean)
      : readStringList(keywordsRaw);

  const hint: StructuredRecipeHint = {
    name: readFirstString(best.name),
    author: readFirstString(best.author),
    description: readFirstString(best.description),
    yieldText: readFirstString(best.recipeYield),
    prepMinutes: parseIsoDurationMinutes(readFirstString(best.prepTime)),
    cookMinutes: parseIsoDurationMinutes(readFirstString(best.cookTime)),
    totalMinutes: parseIsoDurationMinutes(readFirstString(best.totalTime)),
    ingredients: readStringList(best.recipeIngredient ?? best.ingredients),
    instructions: readInstructions(best.recipeInstructions),
    equipment: readStringList(best.tool ?? best.supply),
    keywords,
  };

  return { hint, images, imageMeta };
}
