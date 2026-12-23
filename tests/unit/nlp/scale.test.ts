import { describe, expect, it } from 'vitest';
import { parseIngredientLine } from '$lib/nlp/ingredients';
import { formatQuantity, scaleIngredient, scaleYield } from '$lib/nlp/scale';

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
});
