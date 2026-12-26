import { describe, expect, it } from 'vitest';
import {
  estimateDocumentBackground,
  splitTallSingleColumn,
} from '$lib/import/ocr-geometry';
import { stitchOcrSegments } from '$lib/import/ocr-tiles';
import {
  analyzeRecipeText,
  fillContiguousDirectionGaps,
  isIngredientLine,
  isIngredientListBlock,
  isYieldLine,
  sanitizeForJsonPrompt,
  stripLeadingSectionLabel,
} from '$lib/import/prompt-api-blocks';
import { sanitizeEnumTitles } from '$lib/import/prompt-api-schemas';

describe('prompt-api-blocks deterministic recipe analyzer', () => {
  it('replaces ASCII double quotes to protect Chrome JSON responseConstraint grammar', () => {
    expect(
      sanitizeForJsonPrompt('Cut a 1-inch "breather" hole in a 10" pot'),
    ).toBe('Cut a 1-inch ”breather” hole in a 10” pot');
  });

  it('classifies bulleted, abbreviated, metric, and fraction ingredient lines accurately', () => {
    expect(isIngredientLine('¼ cup canola oil')).toBe(true);
    expect(isIngredientLine('- 1 tsp. kosher salt')).toBe(true);
    expect(isIngredientLine('• 200 g farine')).toBe(true);
    expect(isIngredientLine('Generous ¾ cup (4 ounces) chopped carrots')).toBe(
      true,
    );
    expect(isIngredientLine('MAKES 16 SERVINGS (4 CUPS)')).toBe(false);
    expect(isYieldLine('MAKES 16 SERVINGS (4 CUPS)')).toBe(true);
    expect(isYieldLine('Heat the oil in a large pan.')).toBe(false);

    expect(
      isIngredientListBlock(
        'SAUCE\n- 1 cup tomatoes\n- 2 cloves garlic\n- 1 tbsp. olive oil',
      ),
    ).toBe(true);
    expect(
      isIngredientListBlock(
        'Heat the oil in a large pan over medium heat. Add the garlic and cook 1 minute.',
      ),
    ).toBe(false);
  });

  it('detects general inline colon-prefixed sections (not just FOR THE ...:) and strips trailing yield', () => {
    const text = `Apple Galette

CRUST
1¼ cups flour
½ cup cold butter

FILLING
3 sliced apples
2 tbsp sugar

Make the crust: Pulse flour and cold butter until pea-sized crumbs form.

Shape into a disk and chill 30 minutes.

Bake the galette: Toss apples with sugar, pile onto dough, and bake 40 minutes at 400°F.

MAKES 6 SERVINGS`;

    const analyzed = analyzeRecipeText(text);
    expect(analyzed.ingredientItems.map((i) => i.text)).toEqual([
      '1¼ cups flour',
      '½ cup cold butter',
      '3 sliced apples',
      '2 tbsp sugar',
    ]);
    expect(analyzed.explicitSections).toEqual([
      {
        title: 'Make the Crust',
        steps: [
          'Pulse flour and cold butter until pea-sized crumbs form.',
          'Shape into a disk and chill 30 minutes.',
        ],
      },
      {
        title: 'Bake the Galette',
        steps: [
          'Toss apples with sugar, pile onto dough, and bake 40 minutes at 400°F.',
        ],
      },
    ]);
  });

  it('detects standalone heading lines above direction paragraphs across languages', () => {
    const text = `Cinnamon Rolls
Serves 12

Ingredients
3 cups flour
2 tbsp butter
1/2 cup brown sugar
1 tbsp cinnamon

Directions

Make the Dough
Whisk the flour and warm milk together, then knead until smooth and elastic.

Make the Filling
Beat softened butter with brown sugar and cinnamon until spreadable.

Bake and Glaze
Roll, slice, let rise 45 minutes, and bake at 350°F for 25 minutes.`;

    const analyzed = analyzeRecipeText(text);
    expect(analyzed.explicitSections).toEqual([
      {
        title: 'Make the Dough',
        steps: [
          'Whisk the flour and warm milk together, then knead until smooth and elastic.',
        ],
      },
      {
        title: 'Make the Filling',
        steps: [
          'Beat softened butter with brown sugar and cinnamon until spreadable.',
        ],
      },
      {
        title: 'Bake and Glaze',
        steps: [
          'Roll, slice, let rise 45 minutes, and bake at 350°F for 25 minutes.',
        ],
      },
    ]);
  });

  it('detects interleaved headed component sections with bound ingredients', () => {
    const text = `Lemon Pasta
Serves 4

Garlic Breadcrumbs
2 tbsp olive oil
1 cup breadcrumbs

Toast breadcrumbs in olive oil until crisp.

Pasta and Sauce
1 lb rigatoni
1 cup ricotta

Boil rigatoni until al dente.

Whisk ricotta with pasta water and toss with pasta.`;

    const analyzed = analyzeRecipeText(text);
    expect(analyzed.explicitSections).toEqual([
      {
        title: 'Garlic Breadcrumbs',
        boundIngredients: ['2 tbsp olive oil', '1 cup breadcrumbs'],
        steps: ['Toast breadcrumbs in olive oil until crisp.'],
      },
      {
        title: 'Pasta and Sauce',
        boundIngredients: ['1 lb rigatoni', '1 cup ricotta'],
        steps: [
          'Boil rigatoni until al dente.',
          'Whisk ricotta with pasta water and toss with pasta.',
        ],
      },
    ]);
  });

  it('fills mid-recipe gaps and enforces monotonic chronological phase order', () => {
    const dirs = [
      'Title',
      'Melt butter in a saucepan until deeply golden and nutty.',
      'Whisk flour, baking soda, and salt in a medium bowl.',
      'Whisk sugars and eggs into the cooled browned butter.',
      'Fold dry ingredients into wet mixture and chill 30 minutes.',
      'Bake at 375°F for 12 minutes until golden at edges.',
      'Makes 24 cookies',
    ];
    const phases = ['Brown Butter', 'Dry Mix', 'Wet Mix', 'Bake'];
    const filled = fillContiguousDirectionGaps(
      dirs,
      ['skip', 'Brown Butter', 'Dry Mix', 'Wet Mix', 'Dry Mix', 'Bake', 'skip'],
      phases,
    );
    expect(filled).toEqual([
      'skip',
      'Brown Butter',
      'Dry Mix',
      'Wet Mix',
      'Wet Mix',
      'Bake',
      'skip',
    ]);
  });

  it('strips leading step numbers and ALL-CAPS section labels cleanly', () => {
    expect(stripLeadingSectionLabel('1. Melt the butter.')).toBe(
      'Melt the butter.',
    );
    expect(stripLeadingSectionLabel('FOR THE SAUCE: Whisk well.')).toBe(
      'Whisk well.',
    );
  });

  it('sanitizes phase titles into unique ASCII-safe enum values', () => {
    const { cleanTitles, enumToIndex } = sanitizeEnumTitles([
      'Herb Oil (Optional)',
      'Crème Fraîche',
      'Crème Fraîche',
    ]);
    expect(cleanTitles).toEqual([
      'Herb Oil Optional',
      'Crme Frache',
      'Crme Frache 3',
    ]);
    expect(enumToIndex.get('Herb Oil Optional')).toBe(0);
    expect(enumToIndex.get('Crme Frache 3')).toBe(2);
  });
});

describe('ocr-geometry adaptive background & tall portrait splitting', () => {
  it('recognizes warm-paper camera photos as documents and rejects dark dish photos', () => {
    // 100x100 warm cream paper (RGB 210, 196, 172 -> lum ~197) with 8% dark text
    const warm = new Uint8ClampedArray(100 * 100 * 4);
    for (let i = 0; i < 100 * 100; i++) {
      const dark = i % 13 === 0;
      warm[i * 4] = dark ? 40 : 210;
      warm[i * 4 + 1] = dark ? 35 : 196;
      warm[i * 4 + 2] = dark ? 30 : 172;
      warm[i * 4 + 3] = 255;
    }
    const warmBg = estimateDocumentBackground(warm, 100, 100);
    expect(warmBg.isDocument).toBe(true);
    expect(warmBg.inkThreshold).toBeLessThan(170);
    expect(warmBg.inkThreshold).toBeGreaterThan(80);

    // 100x100 moody dish photo (RGB 85, 60, 45 -> lum ~66)
    const darkPhoto = new Uint8ClampedArray(100 * 100 * 4);
    for (let i = 0; i < 100 * 100; i++) {
      darkPhoto[i * 4] = 85;
      darkPhoto[i * 4 + 1] = 60;
      darkPhoto[i * 4 + 2] = 45;
      darkPhoto[i * 4 + 3] = 255;
    }
    expect(estimateDocumentBackground(darkPhoto, 100, 100).isDocument).toBe(
      false,
    );
  });

  it('splits tall portrait single-column pages cleanly at the blankest midpoint row', () => {
    const w = 100;
    const h = 240;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    // Fill dark text rows everywhere except a clean white gap at rows 125..135
    for (let y = 10; y < 230; y++) {
      if (y >= 125 && y <= 135) continue;
      for (let x = 10; x < 90; x++) {
        const idx = (y * w + x) * 4;
        data[idx] = 30;
        data[idx + 1] = 30;
        data[idx + 2] = 30;
      }
    }
    const halves = splitTallSingleColumn(data, w, { x: 0, y: 0, w, h }, 200);
    expect(halves).toHaveLength(2);
    expect(halves[0].h).toBeGreaterThanOrEqual(125);
    expect(halves[0].h).toBeLessThanOrEqual(135);
    expect(halves[0].h + halves[1].h).toBe(h);
  });
});

describe('stitchOcrSegments', () => {
  it('preserves newlines between ingredient columns, rejoins split prose sentences, and defers (never drops) intervening sidebars', () => {
    const stitched = stitchOcrSegments([
      'STOCK\n¼ cup oil\n1 cup shallots',
      '6 quarts water\n4 cloves garlic',
      'Pouring slowly prevents pushing through any fat or',
      'Chef note: Serve in small demitasse cups.',
      'impurities that gather at the bottom of the strainer.',
    ]);
    expect(stitched).toContain('1 cup shallots\n6 quarts water');
    expect(stitched).toContain(
      'pushing through any fat or impurities that gather at the bottom of the strainer.',
    );
    // Deferred note is preserved at top rather than silently discarded or breaking the sentence
    expect(stitched).toContain('Chef note: Serve in small demitasse cups.');
    expect(stitched.indexOf('Chef note:')).toBeLessThan(
      stitched.indexOf('Pouring slowly'),
    );
  });
});
