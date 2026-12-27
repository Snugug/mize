/**
 * Pure text, ingredient-line, and step-order diff algorithms for recipe history:
 * prefix/suffix-trimmed word diff, index-based DP LCS for ingredients, and
 * LIS-based minimal reorder detection.
 */
import { splitProcedureLines } from '$lib/nlp';
import { normalizeProcedureText } from './history-canonical';

export interface TextDiffSegment {
  kind: 'same' | 'add' | 'del';
  text: string;
}

export interface IngredientLineDiff {
  kind: 'same' | 'add' | 'del';
  text: string;
}

export interface ProcedureLineDiff {
  kind: 'same' | 'add' | 'del';
  text: string;
  segments?: TextDiffSegment[];
}

const WORD_DIFF_MAX_TOKENS = 800;
const INGREDIENT_DIFF_MAX_LINES = 400;

function tokenizeWords(text: string): string[] {
  if (!text) return [];
  return text.match(/\S+|\s+/g) ?? [text];
}

function mergeSegments(segments: TextDiffSegment[]): TextDiffSegment[] {
  const merged: TextDiffSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const last = merged.at(-1);
    if (last && last.kind === seg.kind) {
      last.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

function dpLcsDiff<T>(
  a: readonly T[],
  b: readonly T[],
  equal: (x: T, y: T) => boolean,
): Array<{ kind: 'same' | 'add' | 'del'; value: T }> {
  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    for (let j = n - 1; j >= 0; j -= 1) {
      row[j] = equal(a[i], b[j])
        ? nextRow[j + 1] + 1
        : Math.max(nextRow[j], row[j + 1]);
    }
  }

  const out: Array<{ kind: 'same' | 'add' | 'del'; value: T }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (equal(a[i], b[j])) {
      out.push({ kind: 'same', value: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', value: a[i] });
      i += 1;
    } else {
      out.push({ kind: 'add', value: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    out.push({ kind: 'del', value: a[i] });
    i += 1;
  }
  while (j < n) {
    out.push({ kind: 'add', value: b[j] });
    j += 1;
  }
  return out;
}

export function diffWords(before: string, after: string): TextDiffSegment[] {
  const normA = normalizeProcedureText(before);
  const normB = normalizeProcedureText(after);
  if (normA === normB) {
    return normA ? [{ kind: 'same', text: normA }] : [];
  }

  const a = tokenizeWords(normA);
  const b = tokenizeWords(normB);

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  const prefixText = a.slice(0, start).join('');
  const suffixText = a.slice(endA).join('');
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);

  const segments: TextDiffSegment[] = [];
  if (prefixText) segments.push({ kind: 'same', text: prefixText });

  if (midA.length > WORD_DIFF_MAX_TOKENS || midB.length > WORD_DIFF_MAX_TOKENS) {
    if (midA.length > 0) segments.push({ kind: 'del', text: midA.join('') });
    if (midB.length > 0) segments.push({ kind: 'add', text: midB.join('') });
  } else {
    for (const op of dpLcsDiff(midA, midB, (x, y) => x === y)) {
      segments.push({ kind: op.kind, text: op.value });
    }
  }

  if (suffixText) segments.push({ kind: 'same', text: suffixText });
  return mergeSegments(segments);
}

export function diffIngredientLines(
  before: readonly string[],
  after: readonly string[],
): IngredientLineDiff[] {
  const normA = before.map((s) => s.trim()).filter(Boolean);
  const normB = after.map((s) => s.trim()).filter(Boolean);

  let start = 0;
  while (start < normA.length && start < normB.length && normA[start] === normB[start]) {
    start += 1;
  }
  let endA = normA.length;
  let endB = normB.length;
  while (endA > start && endB > start && normA[endA - 1] === normB[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  const out: IngredientLineDiff[] = [];
  for (let i = 0; i < start; i += 1) {
    out.push({ kind: 'same', text: normA[i] });
  }
  const midA = normA.slice(start, endA);
  const midB = normB.slice(start, endB);
  if (midA.length > INGREDIENT_DIFF_MAX_LINES || midB.length > INGREDIENT_DIFF_MAX_LINES) {
    for (const text of midA) out.push({ kind: 'del', text });
    for (const text of midB) out.push({ kind: 'add', text });
  } else {
    for (const op of dpLcsDiff(midA, midB, (x, y) => x === y)) {
      out.push({ kind: op.kind, text: op.value });
    }
  }
  for (let i = endA; i < normA.length; i += 1) {
    out.push({ kind: 'same', text: normA[i] });
  }
  return out;
}

export function diffProcedureLines(before: string, after: string): ProcedureLineDiff[] {
  const prevLines = splitProcedureLines(normalizeProcedureText(before));
  const currLines = splitProcedureLines(normalizeProcedureText(after));
  const raw = diffIngredientLines(prevLines, currLines);

  const out: ProcedureLineDiff[] = [];
  let i = 0;
  while (i < raw.length) {
    if (raw[i].kind === 'same') {
      out.push({ kind: 'same', text: raw[i].text });
      i += 1;
      continue;
    }

    const dels: IngredientLineDiff[] = [];
    const adds: IngredientLineDiff[] = [];
    while (i < raw.length && raw[i].kind === 'del') {
      dels.push(raw[i]);
      i += 1;
    }
    while (i < raw.length && raw[i].kind === 'add') {
      adds.push(raw[i]);
      i += 1;
    }

    const pairCount = Math.min(dels.length, adds.length);
    const pairedWords = Array.from({ length: pairCount }, (_, k) =>
      diffWords(dels[k].text, adds[k].text),
    );

    for (let k = 0; k < dels.length; k += 1) {
      if (k < pairCount) {
        out.push({
          kind: 'del',
          text: dels[k].text,
          segments: pairedWords[k].filter((s) => s.kind !== 'add'),
        });
      } else {
        out.push({ kind: 'del', text: dels[k].text });
      }
    }
    for (let k = 0; k < adds.length; k += 1) {
      if (k < pairCount) {
        out.push({
          kind: 'add',
          text: adds[k].text,
          segments: pairedWords[k].filter((s) => s.kind !== 'del'),
        });
      } else {
        out.push({ kind: 'add', text: adds[k].text });
      }
    }
  }
  return out;
}

/**
 * Return the minimal set of surviving step IDs whose relative order changed,
 * computed via Longest Increasing Subsequence over previous indices.
 */
export function computeMovedGroupIds(
  prevIds: readonly string[],
  currIds: readonly string[],
): Set<string> {
  const prevIdx = new Map<string, number>();
  prevIds.forEach((id, idx) => prevIdx.set(id, idx));

  const survivingCurr = currIds.filter((id) => prevIdx.has(id));
  const seq = survivingCurr.map((id) => prevIdx.get(id)!);
  if (seq.length <= 1) return new Set();

  const tails: number[] = [];
  const tailIdx: number[] = [];
  const parent = new Int32Array(seq.length).fill(-1);

  for (let i = 0; i < seq.length; i += 1) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < seq[i]) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = seq[i];
    tailIdx[lo] = i;
    if (lo > 0) parent[i] = tailIdx[lo - 1];
  }

  const kept = new Set<number>();
  let cur = tailIdx[tails.length - 1];
  while (cur !== -1) {
    kept.add(cur);
    cur = parent[cur];
  }

  const moved = new Set<string>();
  survivingCurr.forEach((id, idx) => {
    if (!kept.has(idx)) moved.add(id);
  });
  return moved;
}
