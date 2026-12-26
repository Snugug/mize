import { describe, expect, it } from 'vitest';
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
    expect(sanitizeForJsonPrompt('Cut a 1-inch "breather" hole in a 10" pot')).toBe(
      'Cut a 1-inch ”breather” hole in a 10” pot',
    );
  });

  it('classifies ingredient lines, ingredient blocks, and yield lines accurately', () => {
    expect(isIngredientLine('¼ cup canola oil')).toBe(true);
    expect(isIngredientLine('Generous ¾ cup (4 ounces) chopped carrots')).toBe(true);
    expect(isIngredientLine('MAKES 16 SERVINGS (4 CUPS)')).toBe(false);
    expect(isYieldLine('MAKES 16 SERVINGS (4 CUPS)')).toBe(true);
    expect(isYieldLine('Heat the oil in a large pan.')).toBe(false);

    expect(
      isIngredientListBlock(
        'SAUCE\n1 cup tomatoes\n2 cloves garlic\n1 tbsp olive oil',
      ),
    ).toBe(true);
    expect(
      isIngredientListBlock(
        'Heat the oil in a large pan over medium heat. Add the garlic and cook 1 minute.',
      ),
    ).toBe(false);
  });

  it('detects inline explicit direction sections (FOR THE ...: / TO COMPLETE:) and strips trailing yield', () => {
    const text = `Herb Broth

BROTH
1 tbsp olive oil
4 cups water

GARNISH
2 tbsp chives

FOR THE BROTH: Heat oil in a pot.

Add water and simmer 30 minutes.

TO COMPLETE: Ladle broth into bowls and top with chives.

MAKES 4 SERVINGS`;

    const analyzed = analyzeRecipeText(text);
    expect(analyzed.ingredientItems.map((i) => i.text)).toEqual([
      '1 tbsp olive oil',
      '4 cups water',
      '2 tbsp chives',
    ]);
    expect(analyzed.explicitSections).toEqual([
      {
        title: 'Broth',
        steps: ['Heat oil in a pot.', 'Add water and simmer 30 minutes.'],
      },
      {
        title: 'To Complete',
        steps: ['Ladle broth into bowls and top with chives.'],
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

  it('fills mid-recipe contiguous direction gaps without absorbing trailing yield lines', () => {
    const dirs = [
      'Title',
      'Heat oil in a large pan over medium-high heat.',
      'Continue simmering the broth for 1 hour until deeply flavored.',
      'Ladle into warm bowls and garnish before serving immediately.',
      'Makes 4 servings',
    ];
    const filled = fillContiguousDirectionGaps(dirs, [
      'skip',
      'Broth',
      'skip',
      'Serve',
      'skip',
    ]);
    expect(filled).toEqual(['skip', 'Broth', 'Broth', 'Serve', 'skip']);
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
      'Lobster Coral (Optional)',
      'Crème Fraîche',
      'Crème Fraîche',
    ]);
    expect(cleanTitles).toEqual([
      'Lobster Coral Optional',
      'Crme Frache',
      'Crme Frache 3',
    ]);
    expect(enumToIndex.get('Lobster Coral Optional')).toBe(0);
    expect(enumToIndex.get('Crme Frache 3')).toBe(2);
  });
});

describe('stitchOcrSegments', () => {
  it('preserves newlines between ingredient columns, joins split prose sentences, and skips intervening pull quotes', () => {
    const stitched = stitchOcrSegments([
      'STOCK\n¼ cup oil\n1 cup shallots',
      '6 quarts water\n4 cloves garlic',
      'Pouring slowly prevents pushing through any fat or',
      'Making consommé is an exacting process, and the flavors sparkle.',
      'impurities that gather at the bottom of the strainer.',
    ]);
    expect(stitched).toContain('1 cup shallots\n6 quarts water');
    expect(stitched).toContain(
      'pushing through any fat or impurities that gather at the bottom of the strainer.',
    );
    expect(stitched).not.toContain('Making consommé is an exacting process');
  });
});
