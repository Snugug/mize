/**
 * Yield string parser supporting single values and numeric ranges (e.g. "4 servings", "6–8 portions").
 */
import type { YieldSpec } from '$lib/types';

export function parseYieldString(raw: string): YieldSpec {
  const s = raw.trim();
  const range = s.match(
    /^(\d+(?:\.\d+)?)\s*(?:–|—|-|to)\s*(\d+(?:\.\d+)?)\s*(.*)$/i,
  );
  if (range) {
    return {
      min: Number(range[1]),
      max: Number(range[2]),
      unit: range[3].trim() || 'servings',
    };
  }
  const single = s.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (single) {
    return {
      min: Number(single[1]),
      unit: single[2].trim() || 'servings',
    };
  }
  return { min: 4, unit: s || 'servings' };
}
