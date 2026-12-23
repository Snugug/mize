/**
 * Deterministic ingredient line parser and ingredient name canonicalizer.
 */
import type { AmountRange, IngredientItem } from '$lib/types';
import { normalizeUnit } from './units';

const UNICODE_FRACTIONS: Record<string, number> = {
  '¼': 0.25,
  '½': 0.5,
  '¾': 0.75,
  '⅐': 1 / 7,
  '⅑': 1 / 9,
  '⅒': 0.1,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅕': 0.2,
  '⅖': 0.4,
  '⅗': 0.6,
  '⅘': 0.8,
  '⅙': 1 / 6,
  '⅚': 5 / 6,
  '⅛': 0.125,
  '⅜': 0.375,
  '⅝': 0.625,
  '⅞': 0.875,
};

const FRACTION_CHARS = Object.keys(UNICODE_FRACTIONS).join('');
const NUM_TOKEN = `(?:\\d+\\s+\\d+\\/\\d+|\\d+\\s*[${FRACTION_CHARS}]|\\d+\\/\\d+|\\d*\\.\\d+|\\d+|[${FRACTION_CHARS}])`;
const AMOUNT_RE = new RegExp(
  `^(${NUM_TOKEN})(?:\\s*(?:–|—|-|\\bto\\b)\\s*(${NUM_TOKEN}))?`,
  'i',
);

const NON_SCALABLE_RE = /\b(to taste|as needed|for greasing|for dusting|for serving|optional)\b/i;

const PREP_ADJECTIVES = [
  'finely chopped',
  'roughly chopped',
  'coarsely chopped',
  'freshly ground',
  'freshly grated',
  'lightly beaten',
  'well beaten',
  'room temperature',
  'at room temperature',
  'thinly sliced',
  'thickly sliced',
  'cut into',
  'melted',
  'softened',
  'chilled',
  'cold',
  'warm',
  'hot',
  'minced',
  'diced',
  'chopped',
  'sliced',
  'shredded',
  'grated',
  'crushed',
  'peeled',
  'seeded',
  'cored',
  'trimmed',
  'halved',
  'quartered',
  'cubed',
  'julienned',
  'beaten',
  'whisked',
  'sifted',
  'toasted',
  'divided',
  'packed',
  'unpacked',
];

const IRREGULAR_SINGULARS: Record<string, string> = {
  tomatoes: 'tomato',
  potatoes: 'potato',
  leaves: 'leaf',
  halves: 'half',
  loaves: 'loaf',
  berries: 'berry',
  cherries: 'cherry',
  anchovies: 'anchovy',
  chilies: 'chili',
  chillies: 'chilli',
};

function parseNumberToken(token: string): number {
  const s = token.trim();
  if (s in UNICODE_FRACTIONS) return UNICODE_FRACTIONS[s];

  const uniMixed = s.match(new RegExp(`^(\\d+)\\s*([${FRACTION_CHARS}])$`));
  if (uniMixed) {
    return Number(uniMixed[1]) + UNICODE_FRACTIONS[uniMixed[2]];
  }

  const asciiMixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (asciiMixed) {
    return Number(asciiMixed[1]) + Number(asciiMixed[2]) / Number(asciiMixed[3]);
  }

  const asciiFrac = s.match(/^(\d+)\/(\d+)$/);
  if (asciiFrac) {
    return Number(asciiFrac[1]) / Number(asciiFrac[2]);
  }

  return Number.parseFloat(s);
}

function singularizeWord(word: string): string {
  if (word in IRREGULAR_SINGULARS) return IRREGULAR_SINGULARS[word];
  if (word.length <= 3) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(ches|shes|xes|zes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us')) {
    return word.slice(0, -1);
  }
  return word;
}

/**
 * Normalize an ingredient phrase into a stable grouping key for Shop & Meal views.
 */
export function canonicalizeIngredientName(input: string): string {
  let base = input.split(',')[0].replace(/\([^)]*\)/g, ' ');
  base = base.toLowerCase().trim();

  for (const adj of PREP_ADJECTIVES) {
    const escaped = adj.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    base = base.replace(new RegExp(`\\b${escaped}\\b`, 'g'), ' ');
  }

  base = base
    .replace(/[^a-z0-9\u00c0-\u024f\s&-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!base) return input.trim().toLowerCase();

  const words = base.split(' ');
  const last = words.length - 1;
  words[last] = singularizeWord(words[last]);
  return words.join(' ');
}

function extractLeadingUnit(rest: string): { unit?: string; after: string } {
  const twoWord = rest.match(/^(fl\.?\s*oz\.?|fluid\s+ounces?)\b\.?\s*(.*)$/i);
  if (twoWord) {
    const norm = normalizeUnit(twoWord[1].replace(/\s+/g, ' '));
    if (norm) return { unit: norm, after: twoWord[2] };
  }

  const oneWord = rest.match(/^([a-zA-Z]+\.?)\s+(.*)$/);
  if (oneWord) {
    const norm = normalizeUnit(oneWord[1]);
    if (norm) return { unit: norm, after: oneWord[2] };
  }

  const onlyWord = rest.match(/^([a-zA-Z]+\.?)$/);
  if (onlyWord) {
    const norm = normalizeUnit(onlyWord[1]);
    if (norm) return { unit: norm, after: '' };
  }

  return { after: rest };
}

function splitNameAndPrep(body: string): { name: string; prep?: string } {
  const commaIdx = body.indexOf(',');
  if (commaIdx !== -1) {
    const name = body.slice(0, commaIdx).trim();
    const prep = body.slice(commaIdx + 1).trim();
    return { name: name || body.trim(), prep: prep || undefined };
  }
  return { name: body.trim() };
}

/**
 * Split an ingredient line on top-level " or " only where the following clause starts
 * with its own numeric amount (e.g. "2 tbsp butter or 3 tbsp olive oil").
 * Shared-quantity alternatives like "8 oz radiatore or cascatelli pasta" stay intact.
 */
function splitQuantifiedAlternatives(raw: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;

    if (depth === 0) {
      const slice = raw.slice(i);
      const orMatch = slice.match(/^(\s+or\s+)/i);
      if (orMatch) {
        const after = raw.slice(i + orMatch[1].length).trimStart();
        if (AMOUNT_RE.test(after)) {
          parts.push(raw.slice(start, i).trim());
          start = i + orMatch[1].length;
          i = start - 1;
        }
      }
    }
  }

  parts.push(raw.slice(start).trim());
  return parts.filter(Boolean);
}

function parseSingleBranch(raw: string, id: string): IngredientItem {
  let amount: AmountRange | undefined;
  let rest = raw;

  const amtMatch = raw.match(AMOUNT_RE);
  if (amtMatch) {
    const min = parseNumberToken(amtMatch[1]);
    const max = amtMatch[2] ? parseNumberToken(amtMatch[2]) : undefined;
    if (Number.isFinite(min) && min > 0) {
      amount =
        max !== undefined && Number.isFinite(max) && max > min
          ? { min, max }
          : { min };
      rest = raw.slice(amtMatch[0].length).trimStart();
    }
  }

  let unit: string | undefined;
  if (amount) {
    const extracted = extractLeadingUnit(rest);
    unit = extracted.unit;
    rest = extracted.after.trim();
    if (rest.toLowerCase().startsWith('of ')) {
      rest = rest.slice(3).trim();
    }
  }

  const { name, prep } = splitNameAndPrep(rest || raw);
  const nonScalable = !amount || NON_SCALABLE_RE.test(raw);
  const canonicalKey = canonicalizeIngredientName(name);

  return {
    id,
    raw,
    ...(amount ? { amount } : {}),
    ...(unit ? { unit } : {}),
    name,
    ...(prep ? { prep } : {}),
    canonicalKey,
    scalable: !nonScalable,
  };
}

/**
 * Parse a single natural-language ingredient line into a structured IngredientItem,
 * supporting quantified either/or alternatives (e.g. "2 tbsp butter or 3 tbsp olive oil").
 */
export function parseIngredientLine(
  rawInput: string,
  id: string = crypto.randomUUID(),
): IngredientItem {
  const raw = rawInput.trim().replace(/^[-*•]\s+/, '');
  if (!raw) {
    return {
      id,
      raw: '',
      name: '',
      canonicalKey: '',
      scalable: false,
    };
  }

  const branches = splitQuantifiedAlternatives(raw);
  if (branches.length <= 1) {
    return parseSingleBranch(raw, id);
  }

  const parsedBranches = branches.map((b, idx) =>
    parseSingleBranch(b, idx === 0 ? id : `${id}:alt:${idx}`),
  );
  const [primary, ...alternatives] = parsedBranches;
  const canonicalKey = parsedBranches
    .map((b) => b.canonicalKey)
    .filter(Boolean)
    .sort()
    .join(' || ');

  return {
    ...primary,
    raw,
    canonicalKey: canonicalKey || primary.canonicalKey,
    alternatives,
  };
}

/**
 * Parse a multi-line ingredient textarea block, preserving IDs by index when provided.
 */
export function parseIngredientBlock(
  text: string,
  existingIds: string[] = [],
): IngredientItem[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return lines.map((line, index) =>
    parseIngredientLine(line, existingIds[index] ?? crypto.randomUUID()),
  );
}
