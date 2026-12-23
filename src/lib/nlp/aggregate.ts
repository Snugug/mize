/**
 * Ingredient grouping and unit-aware summation for Recipe Shop View and Meal Shop View.
 */
import type {
  AggregatedIngredient,
  AggregatedSegment,
  IngredientItem,
} from '$lib/types';
import { formatAmountAndUnit } from './scale';
import { chooseDisplayUnit, getUnitDef, type UnitFamily } from './units';

export interface AggregationSource {
  recipeName: string;
  scale: number;
  ingredients: IngredientItem[];
}

interface BucketEntry {
  displayName: string;
  familySums: Map<
    string,
    { family: UnitFamily | 'unitless'; unit?: string; min: number; max: number }
  >;
  notes: Set<string>;
  sources: Set<string>;
}

function addToBucket(
  bucket: BucketEntry,
  item: IngredientItem,
  scale: number,
): void {
  if (!item.scalable || !item.amount) {
    if (item.prep) bucket.notes.add(item.prep);
    else if (!item.amount) bucket.notes.add(item.raw);
    return;
  }

  const sMin = item.amount.min * scale;
  const sMax = (item.amount.max ?? item.amount.min) * scale;
  const def = getUnitDef(item.unit);

  let familyKey: string;
  let family: UnitFamily | 'unitless';
  let unitForBucket: string | undefined;
  let baseMin: number;
  let baseMax: number;

  if (def && def.family !== 'count') {
    familyKey = def.family;
    family = def.family;
    baseMin = sMin * def.toBase;
    baseMax = sMax * def.toBase;
  } else if (def && def.family === 'count') {
    familyKey = `count:${def.canonical}`;
    family = 'count';
    unitForBucket = def.canonical;
    baseMin = sMin;
    baseMax = sMax;
  } else {
    familyKey = 'unitless';
    family = 'unitless';
    baseMin = sMin;
    baseMax = sMax;
  }

  const prev = bucket.familySums.get(familyKey);
  if (prev) {
    prev.min += baseMin;
    prev.max += baseMax;
  } else {
    bucket.familySums.set(familyKey, {
      family,
      unit: unitForBucket,
      min: baseMin,
      max: baseMax,
    });
  }
}

/**
 * Group identical ingredients across one or more recipes and sum compatible units.
 */
export function aggregateIngredients(
  sources: AggregationSource[],
): AggregatedIngredient[] {
  const buckets = new Map<string, BucketEntry>();

  for (const src of sources) {
    for (const item of src.ingredients) {
      const key = item.canonicalKey || item.raw.toLowerCase();
      if (!key) continue;

      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          displayName: item.name || item.raw,
          familySums: new Map(),
          notes: new Set(),
          sources: new Set(),
        };
        buckets.set(key, bucket);
      }

      bucket.sources.add(src.recipeName);
      addToBucket(bucket, item, src.scale);
    }
  }

  const results: AggregatedIngredient[] = [];

  for (const [canonicalKey, bucket] of buckets) {
    const segments: AggregatedSegment[] = [];

    for (const sum of bucket.familySums.values()) {
      const hasRange = sum.max > sum.min + 1e-6;
      if (sum.family !== 'count' && sum.family !== 'unitless') {
        const chosen = chooseDisplayUnit(
          sum.family,
          sum.min,
          hasRange ? sum.max : undefined,
        );
        const text = formatAmountAndUnit(chosen.min, chosen.max, chosen.unit);
        segments.push({
          amount: hasRange
            ? { min: chosen.min, max: chosen.max }
            : { min: chosen.min },
          unit: chosen.unit,
          text,
        });
      } else {
        const text = formatAmountAndUnit(
          sum.min,
          hasRange ? sum.max : undefined,
          sum.unit,
        );
        segments.push({
          amount: hasRange ? { min: sum.min, max: sum.max } : { min: sum.min },
          unit: sum.unit,
          text,
        });
      }
    }

    const notes = [...bucket.notes];
    const amountSummary =
      segments.length > 0
        ? segments.map((s) => s.text).join(' + ')
        : notes.includes('to taste')
          ? 'to taste'
          : '';

    results.push({
      canonicalKey,
      displayName: bucket.displayName,
      segments,
      amountSummary,
      notes,
      sources: [...bucket.sources],
    });
  }

  return results;
}
