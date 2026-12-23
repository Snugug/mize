import { describe, expect, it } from 'vitest';
import { parseIngredientLine } from '$lib/nlp/ingredients';
import {
  formatProcedureText,
  formatQuantity,
  scaleIngredient,
  scaleYield,
} from '$lib/nlp/scale';

describe('scaling and fraction formatting', () => {
  it('formats kitchen fractions cleanly for volume and count units', () => {
    expect(formatQuantity(0.25, 'cup')).toBe('¼');
    expect(formatQuantity(1.5, 'tbsp')).toBe('1½');
    expect(formatQuantity(2.3333, 'cup')).toBe('2⅓');
    expect(formatQuantity(700, 'g')).toBe('700');
    expect(formatQuantity(1.5, 'lb')).toBe('1½');
  });

  it('scales quantities and promotes same-family units cleanly', () => {
    const butter = parseIngredientLine('2 tbsp unsalted butter');
    const doubled = scaleIngredient(butter, 2);
    expect(doubled.quantityText).toBe('¼ cup');

    const garlic = parseIngredientLine('5 cloves garlic, minced');
    const halved = scaleIngredient(garlic, 0.5);
    expect(halved.quantityText).toBe('2½ cloves');

    const mushrooms = parseIngredientLine('700g mixed wild mushrooms');
    const doubledMushrooms = scaleIngredient(mushrooms, 2);
    expect(doubledMushrooms.quantityText).toBe('1.4 kg');
  });

  it('does not scale non-scalable ingredients', () => {
    const salt = parseIngredientLine('Kosher salt, to taste');
    const scaled = scaleIngredient(salt, 3);
    expect(scaled.quantityText).toBe('');
    expect(scaled.fullText).toBe('Kosher salt, to taste');
  });

  it('scales single and range yield specs', () => {
    expect(scaleYield({ min: 6, max: 8, unit: 'portions' }, 2)).toBe('12–16 portions');
    expect(scaleYield({ min: 4, unit: 'sandwiches' }, 1.5)).toBe('6 sandwiches');
    expect(scaleYield({ min: 4, unit: 'sandwiches' }, 0.5)).toBe('2 sandwiches');
  });

  it('converts ASCII fractions and kitchen decimals in procedure prose to Unicode fractions', () => {
    expect(
      formatProcedureText(
        'Boil 1 1/2 lb lobsters for 7-8 minutes, add 2.5 cups stock, 3/4 tsp salt, and 1/8 tsp cayenne.',
      ),
    ).toBe(
      'Boil 1½ lb lobsters for 7-8 minutes, add 2½ cups stock, ¾ tsp salt, and ⅛ tsp cayenne.',
    );
    expect(formatProcedureText('Add 0.5 cup water and 1.25 tbsp oil.')).toBe(
      'Add ½ cup water and 1¼ tbsp oil.',
    );
    expect(formatProcedureText('Cook 2/3 of the mixture, reserving 1/3.')).toBe(
      'Cook ⅔ of the mixture, reserving ⅓.',
    );
    // Preserves non-fraction ratios/dates/non-unicode fractions untouched
    expect(formatProcedureText('Use 3/16 inch slices on 12/25/2026.')).toBe(
      'Use 3/16 inch slices on 12/25/2026.',
    );
  });
});
