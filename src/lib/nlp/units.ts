/**
 * Measurement unit tables, alias normalization, family conversion, and display pluralization.
 */

export type UnitFamily =
  | 'us-volume'
  | 'metric-volume'
  | 'us-weight'
  | 'metric-weight'
  | 'count';

export interface UnitDef {
  canonical: string;
  family: UnitFamily;
  toBase: number;
  plural: string;
  useFractions: boolean;
}

const DEFS: UnitDef[] = [
  // US Volume (base = tsp)
  { canonical: 'tsp', family: 'us-volume', toBase: 1, plural: 'tsp', useFractions: true },
  { canonical: 'tbsp', family: 'us-volume', toBase: 3, plural: 'tbsp', useFractions: true },
  { canonical: 'fl oz', family: 'us-volume', toBase: 6, plural: 'fl oz', useFractions: true },
  { canonical: 'cup', family: 'us-volume', toBase: 48, plural: 'cups', useFractions: true },
  { canonical: 'pt', family: 'us-volume', toBase: 96, plural: 'pt', useFractions: true },
  { canonical: 'qt', family: 'us-volume', toBase: 192, plural: 'qt', useFractions: true },
  { canonical: 'gal', family: 'us-volume', toBase: 768, plural: 'gal', useFractions: true },

  // Metric Volume (base = ml)
  { canonical: 'ml', family: 'metric-volume', toBase: 1, plural: 'ml', useFractions: false },
  { canonical: 'l', family: 'metric-volume', toBase: 1000, plural: 'l', useFractions: false },

  // US Weight (base = oz)
  { canonical: 'oz', family: 'us-weight', toBase: 1, plural: 'oz', useFractions: true },
  { canonical: 'lb', family: 'us-weight', toBase: 16, plural: 'lb', useFractions: true },

  // Metric Weight (base = g)
  { canonical: 'g', family: 'metric-weight', toBase: 1, plural: 'g', useFractions: false },
  { canonical: 'kg', family: 'metric-weight', toBase: 1000, plural: 'kg', useFractions: false },

  // Count / Culinary Units
  { canonical: 'clove', family: 'count', toBase: 1, plural: 'cloves', useFractions: true },
  { canonical: 'can', family: 'count', toBase: 1, plural: 'cans', useFractions: true },
  { canonical: 'package', family: 'count', toBase: 1, plural: 'packages', useFractions: true },
  { canonical: 'stick', family: 'count', toBase: 1, plural: 'sticks', useFractions: true },
  { canonical: 'slice', family: 'count', toBase: 1, plural: 'slices', useFractions: true },
  { canonical: 'piece', family: 'count', toBase: 1, plural: 'pieces', useFractions: true },
  { canonical: 'sprig', family: 'count', toBase: 1, plural: 'sprigs', useFractions: true },
  { canonical: 'stalk', family: 'count', toBase: 1, plural: 'stalks', useFractions: true },
  { canonical: 'bunch', family: 'count', toBase: 1, plural: 'bunches', useFractions: true },
  { canonical: 'head', family: 'count', toBase: 1, plural: 'heads', useFractions: true },
  { canonical: 'leaf', family: 'count', toBase: 1, plural: 'leaves', useFractions: true },
  { canonical: 'pinch', family: 'count', toBase: 1, plural: 'pinches', useFractions: true },
  { canonical: 'dash', family: 'count', toBase: 1, plural: 'dashes', useFractions: true },
];

export const UNIT_BY_CANONICAL = new Map<string, UnitDef>(
  DEFS.map((d) => [d.canonical, d]),
);

const ALIASES: Record<string, string> = {
  tsp: 'tsp',
  'tsp.': 'tsp',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
  t: 'tsp',
  tbsp: 'tbsp',
  'tbsp.': 'tbsp',
  tbs: 'tbsp',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  'fl oz': 'fl oz',
  'fl. oz.': 'fl oz',
  'fluid ounce': 'fl oz',
  'fluid ounces': 'fl oz',
  c: 'cup',
  'c.': 'cup',
  cup: 'cup',
  cups: 'cup',
  pt: 'pt',
  pint: 'pt',
  pints: 'pt',
  qt: 'qt',
  quart: 'qt',
  quarts: 'qt',
  gal: 'gal',
  gallon: 'gal',
  gallons: 'gal',
  ml: 'ml',
  milliliter: 'ml',
  milliliters: 'ml',
  millilitre: 'ml',
  millilitres: 'ml',
  l: 'l',
  liter: 'l',
  liters: 'l',
  litre: 'l',
  litres: 'l',
  oz: 'oz',
  'oz.': 'oz',
  ounce: 'oz',
  ounces: 'oz',
  lb: 'lb',
  'lb.': 'lb',
  lbs: 'lb',
  'lbs.': 'lb',
  pound: 'lb',
  pounds: 'lb',
  g: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  clove: 'clove',
  cloves: 'clove',
  can: 'can',
  cans: 'can',
  pkg: 'package',
  package: 'package',
  packages: 'package',
  stick: 'stick',
  sticks: 'stick',
  slice: 'slice',
  slices: 'slice',
  piece: 'piece',
  pieces: 'piece',
  sprig: 'sprig',
  sprigs: 'sprig',
  stalk: 'stalk',
  stalks: 'stalk',
  bunch: 'bunch',
  bunches: 'bunch',
  head: 'head',
  heads: 'head',
  leaf: 'leaf',
  leaves: 'leaf',
  pinch: 'pinch',
  pinches: 'pinch',
  dash: 'dash',
  dashes: 'dash',
};

export function normalizeUnit(token: string): string | undefined {
  const cleaned = token.trim().toLowerCase().replace(/\.$/, '');
  return ALIASES[cleaned] ?? ALIASES[token.trim().toLowerCase()];
}

export function getUnitDef(canonical?: string): UnitDef | undefined {
  return canonical ? UNIT_BY_CANONICAL.get(canonical) : undefined;
}

export function formatUnitLabel(canonical: string, quantity: number): string {
  const def = UNIT_BY_CANONICAL.get(canonical);
  if (!def) return canonical;
  return quantity > 1.0001 ? def.plural : def.canonical;
}

/**
 * Pick the most natural culinary unit for a base-unit quantity within a family.
 */
export function chooseDisplayUnit(
  family: UnitFamily,
  baseMin: number,
  baseMax?: number,
): { unit: string; min: number; max?: number } {
  const ref = baseMax ?? baseMin;

  if (family === 'us-volume') {
    const tbspMin = baseMin / 3;
    const isQuarterCup = Math.abs(baseMin - 12) < 0.01 && baseMax === undefined;
    if (ref >= 24 || isQuarterCup) {
      return {
        unit: 'cup',
        min: baseMin / 48,
        max: baseMax !== undefined ? baseMax / 48 : undefined,
      };
    }
    if (ref >= 3) {
      return {
        unit: 'tbsp',
        min: tbspMin,
        max: baseMax !== undefined ? baseMax / 3 : undefined,
      };
    }
    return { unit: 'tsp', min: baseMin, max: baseMax };
  }

  if (family === 'metric-volume') {
    if (ref >= 1000) {
      return {
        unit: 'l',
        min: baseMin / 1000,
        max: baseMax !== undefined ? baseMax / 1000 : undefined,
      };
    }
    return { unit: 'ml', min: baseMin, max: baseMax };
  }

  if (family === 'us-weight') {
    if (ref >= 16) {
      return {
        unit: 'lb',
        min: baseMin / 16,
        max: baseMax !== undefined ? baseMax / 16 : undefined,
      };
    }
    return { unit: 'oz', min: baseMin, max: baseMax };
  }

  if (family === 'metric-weight') {
    if (ref >= 1000) {
      return {
        unit: 'kg',
        min: baseMin / 1000,
        max: baseMax !== undefined ? baseMax / 1000 : undefined,
      };
    }
    return { unit: 'g', min: baseMin, max: baseMax };
  }

  return { unit: '', min: baseMin, max: baseMax };
}
