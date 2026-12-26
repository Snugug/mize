/**
 * Deterministic source-line numbering, cross-page sentence stitching, and
 * verbatim line-ID expansion for extractive on-device Prompt API structuring.
 */

const MAX_CHUNK_CHARS = 280;
const SENTENCE_TERMINATOR_RE = /[.!?:)"”’\]]$/;
const PROTECTED_ABBREV_RE =
  /\b(?:tbsp|tsp|oz|lb|lbs|pt|qt|gal|min|mins|hr|hrs|sec|secs|deg|approx|p|pp|no|e\.g|i\.e|vs|fig|st|dr|mr|mrs|ms)\.$/i;

/**
 * Joins multi-page OCR transcriptions without synthetic page headers, stitching
 * sentences that wrap mid-sentence from the bottom of one page to the top of the next.
 */
export function joinTranscribedPages(pages: readonly string[]): string {
  let combined = '';
  for (const raw of pages) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!combined) {
      combined = trimmed;
      continue;
    }
    const endsMidSentence = !SENTENCE_TERMINATOR_RE.test(combined);
    combined = endsMidSentence
      ? `${combined} ${trimmed}`
      : `${combined}\n\n${trimmed}`;
  }
  return combined;
}

/**
 * Splits prose into individual sentences while preserving culinary abbreviations
 * ("tbsp.", "lb.", "min.", "p. 73"), decimals ("1.5"), and closing quotes/parens.
 */
export function splitIntoSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch !== '.' && ch !== '!' && ch !== '?') continue;

    // Include trailing closing quote/paren right after punctuation (e.g. `cap.)`)
    let end = i + 1;
    while (end < clean.length && /[)"”’\]]/.test(clean[end])) {
      end += 1;
    }

    // Must be followed by whitespace + start of next sentence (or end of string)
    if (end < clean.length && !/\s/.test(clean[end])) continue;

    // Skip decimals like "1.5"
    if (
      ch === '.' &&
      i > 0 &&
      i + 1 < clean.length &&
      /\d/.test(clean[i - 1]) &&
      /\d/.test(clean[i + 1])
    ) {
      continue;
    }

    // Skip protected abbreviations like "tbsp. oil", "p. 73", "5 min. until"
    // unless followed by an uppercase sentence starter like "1 hr. Strain...".
    const candidate = clean.slice(start, end).trim();
    const nextChar = clean.slice(end).trimStart().charAt(0);
    const nextIsSentenceStart = /^[A-Z]/.test(nextChar);
    if (
      ch === '.' &&
      !nextIsSentenceStart &&
      PROTECTED_ABBREV_RE.test(clean.slice(start, i + 1))
    ) {
      continue;
    }

    if (candidate) {
      sentences.push(candidate);
      start = end;
      while (start < clean.length && /\s/.test(clean[start])) start += 1;
      i = start - 1;
    }
  }

  const remainder = clean.slice(start).trim();
  if (remainder) sentences.push(remainder);
  return sentences;
}

/**
 * Splits recipe source text into compact 1-based referenceable lines.
 * Preserves short lines/paragraphs as-is and chunks long paragraphs (> 280 chars)
 * on sentence boundaries without dropping a single character.
 */
export function splitSourceLines(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n?/g, '\n');
  const rawLines = normalized
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0);

  const out: string[] = [];
  for (const line of rawLines) {
    if (line.length <= MAX_CHUNK_CHARS) {
      out.push(line);
      continue;
    }
    const sentences = splitIntoSentences(line);
    if (sentences.length <= 1) {
      out.push(line);
      continue;
    }
    let chunk = '';
    for (const sentence of sentences) {
      if (!chunk) {
        chunk = sentence;
      } else if (chunk.length + 1 + sentence.length <= MAX_CHUNK_CHARS) {
        chunk = `${chunk} ${sentence}`;
      } else {
        out.push(chunk);
        chunk = sentence;
      }
    }
    if (chunk) out.push(chunk);
  }

  return out;
}

/**
 * Formats 1-based numbered source lines (`[1] ...`) within a character budget.
 */
export function buildNumberedSource(
  lines: readonly string[],
  maxChars: number,
): string {
  const parts: string[] = [];
  let total = 0;

  for (let i = 0; i < lines.length; i++) {
    const entry = `[${i + 1}] ${lines[i]}`;
    const addition = parts.length === 0 ? entry.length : entry.length + 1;
    if (parts.length > 0 && total + addition > maxChars) break;
    parts.push(entry);
    total += addition;
  }

  return parts.join('\n');
}

/**
 * Resolves 1-based model-returned line IDs back into verbatim checkable action lines.
 * Deduplicates IDs, ignores out-of-range IDs, and splits multi-sentence chunks cleanly.
 */
export function expandLineIdsToProcedure(
  ids: readonly unknown[],
  lines: readonly string[],
): string[] {
  const seen = new Set<number>();
  const out: string[] = [];

  for (const raw of ids) {
    if (typeof raw !== 'number' || !Number.isInteger(raw)) continue;
    if (raw < 1 || raw > lines.length || seen.has(raw)) continue;
    seen.add(raw);
    const sentences = splitIntoSentences(lines[raw - 1]);
    if (sentences.length > 0) {
      out.push(...sentences);
    } else {
      out.push(lines[raw - 1]);
    }
  }

  return out;
}
