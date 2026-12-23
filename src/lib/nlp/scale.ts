/**
 * Recipe quantity & yield scaling with kitchen-friendly fractions and unit promotion.
 */
import type {
  IngredientItem,
  ScaledIngredientDisplay,
  YieldSpec,
} from '$lib/types';
import { chooseDisplayUnit, formatUnitLabel, getUnitDef } from './units';

const KITCHEN_FRACTIONS: Array<[number, string]> = [
  [1 / 8, '⅛'],
  [1 / 4, '¼'],
  [1 / 3, '⅓'],
  [3 / 8, '⅜'],
  [1 / 2, '½'],
  [5 / 8, '⅝'],
  [2 / 3, '⅔'],
  [3 / 4, '¾'],
  [7 / 8, '⅞'],
];

function roundClean(value: number): string {
  if (value >= 100) return String(Math.round(value));
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(2)));
}

/**
 * Format a numeric quantity using kitchen fractions for US/count units or clean decimals for metric.
 */
export function formatQuantity(value: number, unit?: string): string {
  const def = getUnitDef(unit);
  const useFractions = def ? def.useFractions : true;

  if (!useFractions) {
    return roundClean(value);
  }

  const whole = Math.floor(value + 1e-6);
  const frac = value - whole;

  if (frac < 0.04) {
    return String(whole);
  }
  if (frac > 0.96) {
    return String(whole + 1);
  }

  let bestGlyph: string | undefined;
  let bestDiff = 0.045;
  for (const [target, glyph] of KITCHEN_FRACTIONS) {
    const diff = Math.abs(frac - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestGlyph = glyph;
    }
  }

  if (bestGlyph) {
    return whole > 0 ? `${whole}${bestGlyph}` : bestGlyph;
  }

  return roundClean(value);
}

export function formatAmountAndUnit(
  min: number,
  max: number | undefined,
  unit?: string,
): string {
  let displayUnit = unit;
  let dMin = min;
  let dMax = max;

  const def = getUnitDef(unit);
  if (def && def.family !== 'count') {
    const chosen = chooseDisplayUnit(
      def.family,
      min * def.toBase,
      max !== undefined ? max * def.toBase : undefined,
    );
    displayUnit = chosen.unit;
    dMin = chosen.min;
    dMax = chosen.max;
  }

  const numStr =
    dMax !== undefined && dMax > dMin
      ? `${formatQuantity(dMin, displayUnit)}–${formatQuantity(dMax, displayUnit)}`
      : formatQuantity(dMin, displayUnit);

  if (!displayUnit) return numStr;
  const label = formatUnitLabel(displayUnit, dMax ?? dMin);
  return `${numStr} ${label}`;
}

export function scaleIngredient(
  item: IngredientItem,
  scale: number,
): ScaledIngredientDisplay {
  if (!item.scalable || !item.amount) {
    return {
      item,
      quantityText: '',
      nameText: item.name,
      prepText: item.prep,
      fullText: item.raw,
    };
  }

  const min = item.amount.min * scale;
  const max = item.amount.max !== undefined ? item.amount.max * scale : undefined;
  const quantityText = formatAmountAndUnit(min, max, item.unit);
  const prepSuffix = item.prep ? `, ${item.prep}` : '';
  const fullText = `${quantityText} ${item.name}${prepSuffix}`.trim();

  return {
    item,
    quantityText,
    nameText: item.name,
    prepText: item.prep,
    fullText,
  };
}

export function scaleYield(yieldSpec: YieldSpec, scale: number): string {
  const min = yieldSpec.min * scale;
  const max = yieldSpec.max !== undefined ? yieldSpec.max * scale : undefined;
  const numPart =
    max !== undefined && max > min
      ? `${formatQuantity(min)}–${formatQuantity(max)}`
      : formatQuantity(min);
  return yieldSpec.unit ? `${numPart} ${yieldSpec.unit}` : numPart;
}
