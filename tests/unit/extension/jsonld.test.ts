// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  extractJsonLdRecipe,
  parseIsoDurationMinutes,
} from '../../../extension/src/scrape/jsonld';

describe('parseIsoDurationMinutes', () => {
  it('parses hours, minutes, days, seconds, and fractional values', () => {
    expect(parseIsoDurationMinutes('PT45M')).toBe(45);
    expect(parseIsoDurationMinutes('PT1H30M')).toBe(90);
    expect(parseIsoDurationMinutes('PT1.5H')).toBe(90);
    expect(parseIsoDurationMinutes('P1DT2H30M')).toBe(1590);
    expect(parseIsoDurationMinutes('PT90S')).toBe(2);
    expect(parseIsoDurationMinutes('PT0M')).toBeUndefined();
    expect(parseIsoDurationMinutes('invalid')).toBeUndefined();
  });
});

describe('extractJsonLdRecipe', () => {
  it('extracts Yoast @graph recipe, resolves @id image refs, HowToSections, and decodes HTML entities safely', () => {
    const brokenScript = '{ not valid json ';
    const yoastGraph = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'ImageObject',
          '@id': 'https://example.com/pasta/#primaryimage',
          contentUrl: '/images/pasta-hero.jpg',
        },
        {
          '@type': ['Recipe'],
          name: 'Lemon &amp; Garlic <b>Pasta</b>',
          author: { '@type': 'Person', name: 'Chef Ada' },
          recipeYield: ['4 servings', '4'],
          prepTime: 'PT15M',
          cookTime: 'PT20M',
          totalTime: 'PT35M',
          image: [
            { '@id': 'https://example.com/pasta/#primaryimage' },
            { '@type': 'ImageObject', url: 'https://cdn.example.com/pasta-2.webp' },
          ],
          recipeIngredient: [
            '1 lb spaghetti &amp; reserve pasta water',
            '4 tbsp unsalted butter, divided',
          ],
          recipeInstructions: [
            {
              '@type': 'HowToSection',
              name: 'Cook Pasta',
              itemListElement: [
                {
                  '@type': 'HowToStep',
                  text: 'Boil <em>salted</em> water and cook pasta for 8 minutes.',
                },
              ],
            },
            {
              '@type': 'HowToSection',
              name: 'Lemon Sauce',
              itemListElement: [
                {
                  '@type': 'HowToStep',
                  text: 'Melt butter &amp; whisk in lemon juice.',
                },
              ],
            },
          ],
          tool: [{ '@type': 'HowToTool', name: 'Large pot' }, 'Whisk'],
        },
      ],
    });

    const result = extractJsonLdRecipe(
      [brokenScript, yoastGraph],
      'https://example.com/pasta/',
    );

    expect(result.hint).not.toBeNull();
    expect(result.hint?.name).toBe('Lemon & Garlic Pasta');
    expect(result.hint?.author).toBe('Chef Ada');
    expect(result.hint?.yieldText).toBe('4 servings');
    expect(result.hint?.prepMinutes).toBe(15);
    expect(result.hint?.cookMinutes).toBe(20);
    expect(result.hint?.totalMinutes).toBe(35);
    expect(result.hint?.ingredients).toEqual([
      '1 lb spaghetti & reserve pasta water',
      '4 tbsp unsalted butter, divided',
    ]);
    expect(result.hint?.instructions).toEqual([
      {
        section: 'Cook Pasta',
        steps: ['Boil salted water and cook pasta for 8 minutes.'],
      },
      {
        section: 'Lemon Sauce',
        steps: ['Melt butter & whisk in lemon juice.'],
      },
    ]);
    expect(result.hint?.equipment).toEqual(['Large pot', 'Whisk']);
    expect(result.images).toEqual([
      'https://example.com/images/pasta-hero.jpg',
      'https://cdn.example.com/pasta-2.webp',
    ]);
  });

  it('returns null hint when no Recipe node exists', () => {
    const article = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'About our kitchen',
    });
    const result = extractJsonLdRecipe([article], 'https://example.com/about');
    expect(result.hint).toBeNull();
    expect(result.images).toEqual([]);
  });

  it('recurses into nested HowToStep.itemListElement inside HowToSection', () => {
    const nested = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: 'Nested Steps Tart',
      recipeIngredient: ['1 cup flour'],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Crust',
          itemListElement: [
            {
              '@type': 'HowToStep',
              name: 'Mix crust',
              itemListElement: [
                { '@type': 'HowToDirection', text: 'Pulse flour and butter.' },
                { '@type': 'HowToTip', text: 'Keep butter cold.' },
              ],
            },
          ],
        },
      ],
    });
    const result = extractJsonLdRecipe([nested], 'https://example.com/tart');
    expect(result.hint?.instructions).toEqual([
      {
        section: 'Crust',
        steps: ['Pulse flour and butter.', 'Keep butter cold.'],
      },
    ]);
  });
});
