import { describe, expect, it } from 'vitest';
import { aggregateIngredients } from '$lib/nlp/aggregate';
import { parseIngredientLine } from '$lib/nlp/ingredients';

describe('aggregateIngredients', () => {
  it('sums repeated ingredients across groups within one recipe', () => {
    const rows = aggregateIngredients([
      {
        recipeName: 'Brown Butter Dressing',
        scale: 1,
        ingredients: [
          parseIngredientLine('2 tbsp unsalted butter'),
          parseIngredientLine('4 tbsp unsalted butter, melted'),
          parseIngredientLine('2 large eggs, lightly beaten'),
        ],
      },
    ]);
    const butter = rows.find((r) => r.canonicalKey === 'unsalted butter');
    expect(butter).toBeDefined();
    expect(butter?.amountSummary).toBe('6 tbsp');
    expect(butter?.sources).toEqual(['Brown Butter Dressing']);
  });

  it('sums compatible units across multiple recipes in a meal at different scales', () => {
    const rows = aggregateIngredients([
      {
        recipeName: 'Brown Butter Dressing',
        scale: 2,
        ingredients: [
          parseIngredientLine('2 tbsp unsalted butter'),
          parseIngredientLine('4 tbsp unsalted butter'),
        ],
      },
      {
        recipeName: 'Lobster Mac & Cheese',
        scale: 1,
        ingredients: [
          parseIngredientLine('2 tbsp unsalted butter, melted'),
          parseIngredientLine('4 cups shredded Gruyère cheese'),
        ],
      },
    ]);
    const butter = rows.find((r) => r.canonicalKey === 'unsalted butter');
    // (2 + 4) * 2 + 2 = 14 tbsp -> ⅞ cup or 14 tbsp
    expect(butter).toBeDefined();
    expect(butter?.sources).toEqual(['Brown Butter Dressing', 'Lobster Mac & Cheese']);
    expect(butter?.amountSummary).toBe('⅞ cup');
  });

  it('keeps incompatible measurement families side-by-side in the same row', () => {
    const rows = aggregateIngredients([
      {
        recipeName: 'Soup',
        scale: 1,
        ingredients: [parseIngredientLine('200g mixed wild mushrooms')],
      },
      {
        recipeName: 'Side',
        scale: 1,
        ingredients: [parseIngredientLine('2 cups mixed wild mushrooms')],
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].amountSummary).toBe('200 g + 2 cups');
  });

  it('preserves and sums either/or ingredient choices cleanly for shopping', () => {
    const rows = aggregateIngredients([
      {
        recipeName: 'Dressing',
        scale: 1,
        ingredients: [
          parseIngredientLine('2 tbsp unsalted butter or 3 tbsp olive oil'),
          parseIngredientLine('4 tbsp unsalted butter'),
        ],
      },
      {
        recipeName: 'Side',
        scale: 1,
        ingredients: [
          parseIngredientLine('2 tbsp unsalted butter or 3 tbsp olive oil'),
        ],
      },
    ]);

    const choice = rows.find((r) => r.canonicalKey.includes('||'));
    expect(choice).toBeDefined();
    expect(choice?.alternatives).toHaveLength(2);
    expect(choice?.displayName).toBe('¼ cup unsalted butter or 6 tbsp olive oil');
    expect(choice?.sources).toEqual(['Dressing', 'Side']);

    const plainButter = rows.find((r) => r.canonicalKey === 'unsalted butter');
    expect(plainButter?.amountSummary).toBe('¼ cup');
  });
});
