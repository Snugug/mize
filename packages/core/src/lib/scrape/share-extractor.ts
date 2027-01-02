/**
 * Standalone recipe DOM extractor entry for native shells:
 * - iOS Safari Share Extension (`NSExtensionJavaScriptPreprocessingFile` via `ExtensionPreprocessingJS`)
 * - iOS authenticated capture `WKWebView` & Android WebView (`window.__mizeExtractRecipe()`)
 */
import { extractRecipeFromDocument } from './dom-extractor';
import type {
  InstructionSection,
  ScrapedPage,
  StructuredRecipeHint,
} from './types';

export const MAX_SCRAPED_PAGE_BYTES = 512 * 1024;
const MAX_URL_CHARS = 2048;
const MAX_TITLE_CHARS = 300;
const MAX_HOST_CHARS = 255;
const MAX_AUTHOR_CHARS = 200;
const MAX_DESC_CHARS = 1000;
const MAX_YIELD_CHARS = 120;
const MAX_INGREDIENTS = 150;
const MAX_INGREDIENT_CHARS = 400;
const MAX_INSTRUCTION_SECTIONS = 30;
const MAX_SECTION_TITLE_CHARS = 200;
const MAX_TOTAL_STEPS = 150;
const MAX_STEP_CHARS = 1500;
const MAX_EQUIPMENT = 50;
const MAX_EQUIPMENT_CHARS = 120;
const MAX_KEYWORDS = 30;
const MAX_KEYWORD_CHARS = 80;
const MAX_PAGE_TEXT_CHARS = 14_000;
const MAX_IMAGE_CANDIDATES = 8;
const MAX_MINUTES = 14_400;

function capString(value: string | undefined, maxChars: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxChars);
}

function capMinutes(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.min(MAX_MINUTES, Math.round(value));
}

function capStringList(
  items: readonly string[],
  maxItems: number,
  maxChars: number,
): string[] {
  const out: string[] = [];
  for (const raw of items) {
    if (out.length >= maxItems) break;
    if (typeof raw !== 'string') continue;
    const clean = raw.trim().slice(0, maxChars);
    if (clean) out.push(clean);
  }
  return out;
}

function boundStructuredHint(
  hint: StructuredRecipeHint | null,
): StructuredRecipeHint | null {
  if (!hint) return null;

  const instructions: InstructionSection[] = [];
  let totalSteps = 0;
  for (const sec of hint.instructions) {
    if (
      instructions.length >= MAX_INSTRUCTION_SECTIONS ||
      totalSteps >= MAX_TOTAL_STEPS
    ) {
      break;
    }
    const steps: string[] = [];
    for (const step of sec.steps) {
      if (totalSteps >= MAX_TOTAL_STEPS) break;
      if (typeof step !== 'string') continue;
      const clean = step.trim().slice(0, MAX_STEP_CHARS);
      if (clean) {
        steps.push(clean);
        totalSteps += 1;
      }
    }
    if (steps.length > 0) {
      const section = capString(sec.section, MAX_SECTION_TITLE_CHARS);
      instructions.push({
        ...(section ? { section } : {}),
        steps,
      });
    }
  }

  return {
    ...(capString(hint.name, MAX_TITLE_CHARS)
      ? { name: capString(hint.name, MAX_TITLE_CHARS) }
      : {}),
    ...(capString(hint.author, MAX_AUTHOR_CHARS)
      ? { author: capString(hint.author, MAX_AUTHOR_CHARS) }
      : {}),
    ...(capString(hint.description, MAX_DESC_CHARS)
      ? { description: capString(hint.description, MAX_DESC_CHARS) }
      : {}),
    ...(capString(hint.yieldText, MAX_YIELD_CHARS)
      ? { yieldText: capString(hint.yieldText, MAX_YIELD_CHARS) }
      : {}),
    ...(capMinutes(hint.prepMinutes) !== undefined
      ? { prepMinutes: capMinutes(hint.prepMinutes) }
      : {}),
    ...(capMinutes(hint.cookMinutes) !== undefined
      ? { cookMinutes: capMinutes(hint.cookMinutes) }
      : {}),
    ...(capMinutes(hint.totalMinutes) !== undefined
      ? { totalMinutes: capMinutes(hint.totalMinutes) }
      : {}),
    ingredients: capStringList(
      hint.ingredients,
      MAX_INGREDIENTS,
      MAX_INGREDIENT_CHARS,
    ),
    instructions,
    equipment: capStringList(hint.equipment, MAX_EQUIPMENT, MAX_EQUIPMENT_CHARS),
    keywords: capStringList(hint.keywords, MAX_KEYWORDS, MAX_KEYWORD_CHARS),
  };
}

export function boundScrapedPage(page: ScrapedPage): ScrapedPage {
  const bounded: ScrapedPage = {
    url: (page.url ?? '').slice(0, MAX_URL_CHARS),
    title: (page.title ?? '').slice(0, MAX_TITLE_CHARS),
    originHost: (page.originHost ?? '').slice(0, MAX_HOST_CHARS),
    structured: boundStructuredHint(page.structured),
    pageText: (page.pageText ?? '').slice(0, MAX_PAGE_TEXT_CHARS),
    imageCandidates: capStringList(
      page.imageCandidates ?? [],
      MAX_IMAGE_CANDIDATES,
      MAX_URL_CHARS,
    ),
  };

  // Final UTF-8 serialized budget safety net (strictly <= 512 KB)
  const encoder = new TextEncoder();
  if (encoder.encode(JSON.stringify(bounded)).byteLength > MAX_SCRAPED_PAGE_BYTES) {
    bounded.pageText = bounded.pageText.slice(0, 4000);
    if (
      bounded.structured &&
      encoder.encode(JSON.stringify(bounded)).byteLength > MAX_SCRAPED_PAGE_BYTES
    ) {
      bounded.structured.ingredients = bounded.structured.ingredients
        .slice(0, 60)
        .map((s) => s.slice(0, 200));
      bounded.structured.instructions = bounded.structured.instructions
        .slice(0, 10)
        .map((sec) => ({
          ...(sec.section ? { section: sec.section.slice(0, 100) } : {}),
          steps: sec.steps.slice(0, 20).map((s) => s.slice(0, 400)),
        }));
    }
  }

  return bounded;
}

export function runShareExtractor(
  doc: Document = document,
  url: string = location.href,
): ScrapedPage {
  return boundScrapedPage(extractRecipeFromDocument(doc, url));
}
