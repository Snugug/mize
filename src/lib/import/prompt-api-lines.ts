/**
 * Deterministic line-level classifiers and monotonic direction-gap postprocessing
 * shared across Prompt API OCR stitching (`ocr-tiles.ts`) and recipe block
 * analysis (`prompt-api-blocks.ts`).
 */

export const BULLET_PREFIX_RE = /^[-•*▪◦]\s+/;

const INGREDIENT_START_RE =
  /^(?:about\s+|generous\s+|scant\s+|heaping\s+|a\s+|an\s+|pinch\s+|dash\s+|zest\s+|juice\s+|freshly\s+|flaky\s+|kosher\s+|sea\s+|coarse\s+|salt\s+|pepper\s+|water\s+|oil\s+|\d|[¼½¾⅓⅔⅛⅜⅝⅞])/i;

const UNIT_WORD_RE =
  /\b(?:cup|cups|tbsp\.?|tsp\.?|tablespoon|tablespoons|teaspoon|teaspoons|ounce|ounces|oz\.?|pound|pounds|lb\.?|lbs\.?|quart|quarts|qt\.?|pint|pints|pt\.?|gram|grams|g|kg|ml|l|clove|cloves|sprig|sprigs|sheet|sheets|pinch|large|medium|small|piece|stalk|stalks|bunch|head|can|cans|slice|slices|pkg\.?|package)\b/i;

export const META_LINE_RE =
  /^(?:serves|makes|yield|prep|cook|total|chill|active|inactive|time|note|tip|warning|variation|author|source|nutrition|calories)\b/i;

const YIELD_LINE_RE = /^(?:makes|serves|yield)\b/i;

export const GENERIC_SECTION_LABEL_RE =
  /^(?:directions|instructions|method|preparation|steps|ingredients|notes?|tips?):?$/i;

export function isYieldLine(line: string): boolean {
  const trimmed = line.trim().replace(/\.$/, '');
  return (
    trimmed.length > 0 &&
    trimmed.length < 70 &&
    !/[.!?]/.test(trimmed) &&
    YIELD_LINE_RE.test(trimmed)
  );
}

export function isIngredientLine(line: string): boolean {
  const cleaned = line.trim().replace(BULLET_PREFIX_RE, '').trim();
  if (!cleaned || cleaned.length >= 120) return false;
  if (META_LINE_RE.test(cleaned)) return false;
  if (/\.\s+[A-Z]/.test(cleaned)) return false;
  if (
    /[.!?]$/.test(cleaned) &&
    !/\b(?:tsp|tbsp|oz|lb|lbs|qt|pt|pkg|approx)\.$/i.test(cleaned)
  ) {
    return false;
  }
  return INGREDIENT_START_RE.test(cleaned) || UNIT_WORD_RE.test(cleaned);
}

export function isIngredientListBlock(block: string): boolean {
  const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  if (
    lines.length === 2 &&
    !isIngredientLine(lines[0]) &&
    !/[.!?]$/.test(lines[0]) &&
    lines[0].length < 48 &&
    isIngredientLine(lines[1])
  ) {
    return true;
  }
  let ingCount = 0;
  let sentenceCount = 0;
  for (const line of lines) {
    if (/[.!?]$/.test(line) && line.length > 55) sentenceCount += 1;
    if (isIngredientLine(line)) ingCount += 1;
  }
  return (
    sentenceCount === 0 &&
    ingCount >= Math.max(2, Math.ceil((lines.length - 1) * 0.6))
  );
}

export function isStandaloneDirectionHeading(block: string): boolean {
  const trimmed = block.trim();
  if (!trimmed || trimmed.includes('\n')) return false;
  if (trimmed.length < 3 || trimmed.length > 48) return false;
  if (/[.!?]$/.test(trimmed) || /^\d+[.)]/.test(trimmed)) return false;
  if (META_LINE_RE.test(trimmed) || GENERIC_SECTION_LABEL_RE.test(trimmed)) {
    return false;
  }
  if (isIngredientLine(trimmed)) return false;
  return trimmed.split(/\s+/).length <= 6;
}

export function isProseDirectionBlock(block: string): boolean {
  const trimmed = block.trim();
  return (
    !isYieldLine(trimmed) &&
    !GENERIC_SECTION_LABEL_RE.test(trimmed) &&
    (trimmed.length >= 45 || /[.!?]$/.test(trimmed))
  );
}

/**
 * Fills mid-recipe `'skip'` holes and enforces monotonic chronological order
 * across direction blocks so steps never jump backwards to an earlier phase.
 */
export function fillContiguousDirectionGaps(
  directionBlocks: readonly string[],
  assignments: readonly string[],
  orderedPhaseNames?: readonly string[],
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

  const phaseRank = new Map<string, number>();
  orderedPhaseNames?.forEach((name, idx) => phaseRank.set(name, idx));

  let prev = result[firstAssigned];
  let prevRank = phaseRank.get(prev) ?? -1;
  for (let i = firstAssigned; i <= lastAssigned; i++) {
    if (result[i] === 'skip') {
      const blk = directionBlocks[i]?.trim() ?? '';
      if (blk.length > 35 && !isYieldLine(blk)) {
        result[i] = prev;
      }
    } else {
      const rank = phaseRank.get(result[i]) ?? -1;
      if (rank !== -1 && prevRank !== -1 && rank < prevRank) {
        result[i] = prev;
      } else {
        prev = result[i];
        prevRank = rank;
      }
    }
  }
  return result;
}
