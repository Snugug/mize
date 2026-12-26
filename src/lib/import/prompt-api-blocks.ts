/**
 * Deterministic recipe block splitter and section detector for on-device
 * Prompt API (`LanguageModel`) extraction. Recognizes inline colon-prefixed
 * headings, interleaved headed component blocks, and standalone direction
 * subheadings across languages and layouts.
 */
import {
  BULLET_PREFIX_RE,
  fillContiguousDirectionGaps,
  GENERIC_SECTION_LABEL_RE,
  isIngredientLine,
  isIngredientListBlock,
  isProseDirectionBlock,
  isStandaloneDirectionHeading,
  isYieldLine,
  META_LINE_RE,
} from './prompt-api-lines';
import {
  sanitizeForJsonPrompt,
  stripLeadingSectionLabel,
  toTitleCase,
} from './prompt-api-schemas';

export {
  fillContiguousDirectionGaps,
  isIngredientLine,
  isIngredientListBlock,
  isYieldLine,
  sanitizeForJsonPrompt,
  stripLeadingSectionLabel,
};

const INLINE_COLON_SECTION_RE =
  /^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s()&/'-]{1,42}):\s+(.+)$/s;

export interface ParsedIngredientItem {
  text: string;
  headingBefore?: string;
}

export interface ExplicitRecipeSection {
  title: string;
  steps: string[];
  boundIngredients?: string[];
}

export interface AnalyzedRecipeText {
  ingredientItems: ParsedIngredientItem[];
  directionBlocks: string[];
  explicitSections: ExplicitRecipeSection[] | null;
}

function parseInlineColonSection(
  block: string,
): { title: string; body: string } | null {
  const match = INLINE_COLON_SECTION_RE.exec(block.trim());
  if (!match) return null;
  const rawLabel = match[1].trim();
  const body = match[2].trim();
  if (!body || body.length < 20) return null;
  if (META_LINE_RE.test(rawLabel) || GENERIC_SECTION_LABEL_RE.test(rawLabel)) {
    return null;
  }
  const words = rawLabel.split(/\s+/);
  if (words.length > 6 || /\d/.test(rawLabel)) return null;
  const strippedFor = rawLabel.replace(/^for\s+the\s+/i, '').trim();
  const title = toTitleCase(strippedFor || rawLabel);
  return { title, body };
}

function splitRawBlocks(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const allBlocks: string[] = [];

  for (const para of paragraphs) {
    const lines = para.split('\n').map((l) => l.trim()).filter(Boolean);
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

    const paraIsIngList = isIngredientListBlock(para);
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (/^\d+[.)]\s+\S/.test(line)) {
        flush();
        allBlocks.push(line);
      } else if (
        GENERIC_SECTION_LABEL_RE.test(line) ||
        parseInlineColonSection(line) !== null
      ) {
        flush();
        buf.push(line);
        if (line.length > 85) flush();
      } else if (
        !paraIsIngList &&
        isStandaloneDirectionHeading(line) &&
        idx + 1 < lines.length &&
        isProseDirectionBlock(lines[idx + 1])
      ) {
        flush();
        allBlocks.push(line);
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
  const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
  let pendingHeading = '';
  let blockHeading = '';
  const items: ParsedIngredientItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isIngredientLine(line)) {
      const cleanedText = line.replace(BULLET_PREFIX_RE, '').trim();
      items.push(
        pendingHeading
          ? { text: cleanedText, headingBefore: pendingHeading }
          : items.length === 0 && !blockHeading
            ? { text: cleanedText, headingBefore: 'Unheaded' }
            : { text: cleanedText },
      );
      pendingHeading = '';
    } else if (
      !GENERIC_SECTION_LABEL_RE.test(line) &&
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

function detectStandaloneSections(
  directionBlocks: readonly string[],
): ExplicitRecipeSection[] | null {
  const starts: Array<{ index: number; title: string }> = [];
  for (let i = 1; i < directionBlocks.length - 1; i++) {
    if (
      isStandaloneDirectionHeading(directionBlocks[i]) &&
      isProseDirectionBlock(directionBlocks[i + 1])
    ) {
      starts.push({
        index: i,
        title: toTitleCase(directionBlocks[i].replace(/:$/, '')),
      });
    }
  }
  if (starts.length < 2) return null;

  return starts.map((s, idx) => {
    const end =
      idx + 1 < starts.length ? starts[idx + 1].index : directionBlocks.length;
    const steps: string[] = [];
    for (let j = s.index + 1; j < end; j++) {
      const blk = directionBlocks[j].trim();
      if (!blk || isYieldLine(blk) || GENERIC_SECTION_LABEL_RE.test(blk)) {
        continue;
      }
      steps.push(stripLeadingSectionLabel(blk));
    }
    return { title: s.title, steps };
  });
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
        if (blk && !isYieldLine(blk) && !GENERIC_SECTION_LABEL_RE.test(blk)) {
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

  const inlineStarts: Array<{ index: number; title: string; body: string }> = [];
  for (let i = 0; i < directionBlocks.length; i++) {
    const parsed = parseInlineColonSection(directionBlocks[i]);
    if (parsed) inlineStarts.push({ index: i, ...parsed });
  }

  let explicitSections: ExplicitRecipeSection[] | null = null;
  if (inlineStarts.length >= 2) {
    explicitSections = inlineStarts.map((s, idx) => {
      const end =
        idx + 1 < inlineStarts.length
          ? inlineStarts[idx + 1].index
          : directionBlocks.length;
      const steps = [s.body];
      for (let j = s.index + 1; j < end; j++) {
        const blk = directionBlocks[j].trim();
        if (!blk || isYieldLine(blk)) continue;
        steps.push(blk);
      }
      return { title: s.title, steps };
    });
  } else {
    explicitSections =
      detectInterleavedSections(tagged) ??
      detectStandaloneSections(directionBlocks);
  }

  return { ingredientItems, directionBlocks, explicitSections };
}
