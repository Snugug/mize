/**
 * Deterministic recipe text analyzer for on-device Prompt API (`LanguageModel`)
 * extraction. Separates ingredient lists from direction paragraphs, detects
 * explicit author-written recipe sections (inline `FOR THE ...:` / `TO COMPLETE:`
 * headers or interleaved headed component blocks), and protects JSON schema
 * prompts from unescaped straight double quotes.
 */

import {
  sanitizeForJsonPrompt,
  stripLeadingSectionLabel,
  toTitleCase,
} from './prompt-api-schemas';

export { sanitizeForJsonPrompt, stripLeadingSectionLabel };

const INGREDIENT_START_RE =
  /^(?:about\s+|generous\s+|scant\s+|heaping\s+|a\s+|an\s+|pinch\s+|dash\s+|zest\s+|juice\s+|freshly\s+|flaky\s+|kosher\s+|sea\s+|coarse\s+|salt\s+|pepper\s+|water\s+|oil\s+|\d|[¼½¾⅓⅔⅛⅜⅝⅞])/i;

const UNIT_WORD_RE =
  /\b(?:cup|cups|tbsp|tsp|tablespoon|tablespoons|teaspoon|teaspoons|ounce|ounces|oz|pound|pounds|lb|lbs|quart|quarts|pint|pints|gram|grams|g|kg|ml|clove|cloves|sprig|sprigs|sheet|sheets|pinch|large|medium|small|piece|stalk|stalks|bunch|head|can|cans|slice|slices)\b/i;

const META_LINE_RE =
  /^(?:serves|makes|yield|prep|cook|total|chill|active|inactive|time)\b/i;

const YIELD_LINE_RE = /^(?:makes|serves|yield)\b/i;

const SECTION_HEADER_RE =
  /^(?:FOR THE |TO (?:COMPLETE|SERVE|ASSEMBLE|FINISH|GARNISH|PLATE)|DIRECTIONS|INSTRUCTIONS|METHOD|PREPARATION|INGREDIENTS)/i;

const EXPLICIT_DIR_SECTION_RE =
  /^(?:for\s+the\s+([^:]{2,45}?)|to\s+(complete|serve|assemble|finish|garnish|plate|make\s+[^:]{2,35}?)):\s*(.+)$/is;

export interface ParsedIngredientItem {
  text: string;
  /** Non-empty only when a heading line explicitly precedes this line in the same block. */
  headingBefore?: string;
}

export interface ExplicitRecipeSection {
  title: string;
  steps: string[];
  /** Populated when ingredients are already interleaved directly above this section's steps. */
  boundIngredients?: string[];
}

export interface AnalyzedRecipeText {
  ingredientItems: ParsedIngredientItem[];
  directionBlocks: string[];
  explicitSections: ExplicitRecipeSection[] | null;
}

export function isYieldLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length < 70 &&
    !/[.!?]$/.test(trimmed) &&
    YIELD_LINE_RE.test(trimmed)
  );
}

export function isIngredientLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length < 115 &&
    !/[.!?]$/.test(trimmed) &&
    !META_LINE_RE.test(trimmed) &&
    (INGREDIENT_START_RE.test(trimmed) || UNIT_WORD_RE.test(trimmed))
  );
}

export function isIngredientListBlock(block: string): boolean {
  const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  if (
    lines.length === 2 &&
    !isIngredientLine(lines[0]) &&
    !/[.!?]$/.test(lines[0]) &&
    lines[0].length < 45 &&
    isIngredientLine(lines[1])
  ) {
    return true;
  }
  let ingCount = 0;
  let sentenceCount = 0;
  for (const line of lines) {
    if (/[.!?]$/.test(line) && line.length > 50) sentenceCount += 1;
    if (isIngredientLine(line)) ingCount += 1;
  }
  return (
    sentenceCount === 0 &&
    ingCount >= Math.max(2, Math.ceil((lines.length - 1) * 0.6))
  );
}

function parseExplicitDirectionSection(
  block: string,
): { title: string; body: string } | null {
  const match = EXPLICIT_DIR_SECTION_RE.exec(block.trim());
  if (!match) return null;
  const title = match[1] ? toTitleCase(match[1]) : toTitleCase(`To ${match[2]}`);
  const body = match[3].trim();
  return body ? { title, body } : null;
}

function splitRawBlocks(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const allBlocks: string[] = [];

  for (const para of paragraphs) {
    const lines = para
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 1) {
      allBlocks.push(lines[0]);
      continue;
    }

    let buf: string[] = [];
    const flush = () => {
      if (buf.length > 0) {
        allBlocks.push(buf.join('\n'));
        buf = [];
      }
    };

    for (const line of lines) {
      if (/^\d+[.)]\s+\S/.test(line)) {
        flush();
        allBlocks.push(line);
      } else if (
        SECTION_HEADER_RE.test(line) ||
        /^[A-Z][A-Z\s()&-]{3,}:/.test(line)
      ) {
        flush();
        buf.push(line);
        if (line.length > 90) flush();
      } else if (line.length > 110 && !isIngredientLine(line)) {
        flush();
        allBlocks.push(line);
      } else {
        if (buf.length > 0 && buf[0].length > 110) flush();
        buf.push(line);
      }
    }
    flush();
  }

  return allBlocks;
}

interface BlockTag {
  kind: 'ingredients' | 'direction';
  block: string;
  heading?: string;
  items?: ParsedIngredientItem[];
}

function parseIngredientBlock(
  block: string,
  isFirstBlock: boolean,
): { heading: string; items: ParsedIngredientItem[] } {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  let pendingHeading = '';
  let blockHeading = '';
  const items: ParsedIngredientItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isIngredientLine(line)) {
      items.push(
        pendingHeading
          ? { text: line, headingBefore: pendingHeading }
          : items.length === 0 && !blockHeading
            ? { text: line, headingBefore: 'Unheaded' }
            : { text: line },
      );
      pendingHeading = '';
    } else if (
      !/^ingredients:?$/i.test(line) &&
      !META_LINE_RE.test(line) &&
      line.length < 55
    ) {
      const looksLikeRecipeTitle =
        isFirstBlock && i === 0 && !/^[A-Z\s()&-]+$/.test(line);
      if (!looksLikeRecipeTitle) {
        const cleanHeading = line.replace(/:$/, '').trim();
        pendingHeading = cleanHeading;
        if (!blockHeading) blockHeading = cleanHeading;
      }
    }
  }
  return { heading: blockHeading, items };
}

function detectInterleavedSections(
  tagged: readonly BlockTag[],
): ExplicitRecipeSection[] | null {
  const sections: ExplicitRecipeSection[] = [];
  let i = 0;
  while (i < tagged.length) {
    const cur = tagged[i];
    if (cur.kind === 'ingredients' && cur.heading && cur.items?.length) {
      const steps: string[] = [];
      let j = i + 1;
      while (j < tagged.length && tagged[j].kind === 'direction') {
        const blk = tagged[j].block.trim();
        if (blk && !isYieldLine(blk)) {
          steps.push(stripLeadingSectionLabel(blk));
        }
        j += 1;
      }
      if (steps.length > 0) {
        sections.push({
          title: toTitleCase(cur.heading),
          boundIngredients: cur.items.map((it) => it.text),
          steps,
        });
        i = j;
        continue;
      }
    }
    i += 1;
  }
  return sections.length >= 2 ? sections : null;
}

/**
 * Analyzes raw recipe text into verbatim ingredient items, candidate direction
 * blocks, and (when present) author-explicit culinary sections.
 */
export function analyzeRecipeText(rawText: string): AnalyzedRecipeText {
  const allBlocks = splitRawBlocks(rawText);
  const tagged: BlockTag[] = [];
  const ingredientItems: ParsedIngredientItem[] = [];
  const directionBlocks: string[] = [];

  allBlocks.forEach((block, idx) => {
    if (isIngredientListBlock(block)) {
      const parsed = parseIngredientBlock(block, idx === 0);
      ingredientItems.push(...parsed.items);
      tagged.push({
        kind: 'ingredients',
        block,
        heading: parsed.heading,
        items: parsed.items,
      });
    } else {
      directionBlocks.push(block);
      tagged.push({ kind: 'direction', block });
    }
  });

  // 1. Check inline explicit direction headings ("FOR THE STOCK:", "TO COMPLETE:")
  const explicitStarts: Array<{ index: number; title: string; body: string }> =
    [];
  for (let i = 0; i < directionBlocks.length; i++) {
    const parsed = parseExplicitDirectionSection(directionBlocks[i]);
    if (parsed) explicitStarts.push({ index: i, ...parsed });
  }

  let explicitSections: ExplicitRecipeSection[] | null = null;
  if (explicitStarts.length >= 2) {
    explicitSections = [];
    for (let s = 0; s < explicitStarts.length; s++) {
      const start = explicitStarts[s].index;
      const end =
        s + 1 < explicitStarts.length
          ? explicitStarts[s + 1].index
          : directionBlocks.length;
      const steps = [explicitStarts[s].body];
      for (let j = start + 1; j < end; j++) {
        const blk = directionBlocks[j].trim();
        if (!blk || isYieldLine(blk)) continue;
        steps.push(blk);
      }
      explicitSections.push({ title: explicitStarts[s].title, steps });
    }
  } else {
    // 2. Check interleaved headed component pairs (Heading+Ingredients -> Directions)
    explicitSections = detectInterleavedSections(tagged);
  }

  return { ingredientItems, directionBlocks, explicitSections };
}

/**
 * Prevents accidental mid-recipe `'skip'` holes when classifying direction
 * blocks: any substantial paragraph strictly between the first and last
 * assigned cooking step inherits the immediately preceding phase.
 */
export function fillContiguousDirectionGaps(
  directionBlocks: readonly string[],
  assignments: readonly string[],
): string[] {
  const result = [...assignments];
  const firstAssigned = result.findIndex((v) => v !== 'skip');
  let lastAssigned = -1;
  for (let i = result.length - 1; i >= 0; i--) {
    if (result[i] !== 'skip') {
      lastAssigned = i;
      break;
    }
  }
  if (firstAssigned === -1 || lastAssigned <= firstAssigned) return result;

  let prev = result[firstAssigned];
  for (let i = firstAssigned; i <= lastAssigned; i++) {
    if (result[i] === 'skip') {
      const blk = directionBlocks[i]?.trim() ?? '';
      if (blk.length > 35 && !isYieldLine(blk)) {
        result[i] = prev;
      }
    } else {
      prev = result[i];
    }
  }
  return result;
}
