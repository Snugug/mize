import { describe, expect, it } from 'vitest';
import {
  canonicalizeIngredientName,
  parseIngredientBlock,
  parseIngredientLine,
} from '$lib/nlp/ingredients';

describe('parseIngredientLine', () => {
  it('parses simple quantity, unit, name, and prep notes', () => {
    const item = parseIngredientLine('2 tbsp unsalted butter, melted');
    expect(item.amount).toEqual({ min: 2 });
    expect(item.unit).toBe('tbsp');
    expect(item.name).toBe('unsalted butter');
    expect(item.prep).toBe('melted');
    expect(item.canonicalKey).toBe('unsalted butter');
    expect(item.scalable).toBe(true);
    expect(item.raw).toBe('2 tbsp unsalted butter, melted');
  });

  it('parses Unicode and ASCII mixed fractions', () => {
    const a = parseIngredientLine('1½ cups whole milk');
    expect(a.amount).toEqual({ min: 1.5 });
    expect(a.unit).toBe('cup');
    expect(a.name).toBe('whole milk');

    const b = parseIngredientLine('1 1/4 tsp kosher salt');
    expect(b.amount).toEqual({ min: 1.25 });
    expect(b.unit).toBe('tsp');
    expect(b.name).toBe('kosher salt');

    const c = parseIngredientLine('¾ cup seasoned breadcrumbs');
    expect(c.amount).toEqual({ min: 0.75 });
    expect(c.unit).toBe('cup');
    expect(c.name).toBe('seasoned breadcrumbs');
  });

  it('parses ranges and metric quantities glued to units', () => {
    const a = parseIngredientLine('700g mixed wild mushrooms, sliced');
    expect(a.amount).toEqual({ min: 700 });
    expect(a.unit).toBe('g');
    expect(a.name).toBe('mixed wild mushrooms');
    expect(a.prep).toBe('sliced');

    const b = parseIngredientLine('1.5–2 lb live Maine lobster');
    expect(b.amount).toEqual({ min: 1.5, max: 2 });
    expect(b.unit).toBe('lb');
    expect(b.name).toBe('live Maine lobster');
  });

  it('parses parenthetical package sizes and counts', () => {
    const a = parseIngredientLine('2 (1.5–2 lb) live Maine lobsters');
    expect(a.amount).toEqual({ min: 2 });
    expect(a.name).toContain('live Maine lobsters');
    expect(a.scalable).toBe(true);

    const b = parseIngredientLine('5 cloves garlic, minced');
    expect(b.amount).toEqual({ min: 5 });
    expect(b.unit).toBe('clove');
    expect(b.name).toBe('garlic');
    expect(b.prep).toBe('minced');
    expect(b.canonicalKey).toBe('garlic');
  });

  it('marks to-taste and as-needed items as non-scalable', () => {
    const a = parseIngredientLine('Kosher salt and freshly ground black pepper, to taste');
    expect(a.amount).toBeUndefined();
    expect(a.scalable).toBe(false);
    expect(a.name.toLowerCase()).toContain('kosher salt');
  });

  it('produces identical canonicalKey across prep and plural variants', () => {
    expect(canonicalizeIngredientName('Unsalted Butter, melted')).toBe('unsalted butter');
    expect(canonicalizeIngredientName('unsalted butter')).toBe('unsalted butter');
    expect(canonicalizeIngredientName('Large Eggs, lightly beaten')).toBe('large egg');
    expect(canonicalizeIngredientName('large egg')).toBe('large egg');
    expect(canonicalizeIngredientName('Fresh Tarragon, finely chopped')).toBe('fresh tarragon');
    expect(canonicalizeIngredientName('shredded Gruyère cheese')).toBe('gruyère cheese');
  });

  it('parses multi-line blocks ignoring blank lines and bullet markers', () => {
    const items = parseIngredientBlock(`
      - 4 cups mushroom stock
      * 5 dried shiitake mushrooms

      5 dried porcini mushrooms
    `);
    expect(items).toHaveLength(3);
    expect(items[0].amount).toEqual({ min: 4 });
    expect(items[0].unit).toBe('cup');
    expect(items[1].amount).toEqual({ min: 5 });
  });

  it('parses either/or ingredients with separate quantities and shared quantities', () => {
    const separate = parseIngredientLine('2 tbsp unsalted butter or 3 tbsp olive oil');
    expect(separate.amount).toEqual({ min: 2 });
    expect(separate.unit).toBe('tbsp');
    expect(separate.name).toBe('unsalted butter');
    expect(separate.alternatives).toHaveLength(1);
    expect(separate.alternatives?.[0].amount).toEqual({ min: 3 });
    expect(separate.alternatives?.[0].unit).toBe('tbsp');
    expect(separate.alternatives?.[0].name).toBe('olive oil');

    const shared = parseIngredientLine('8 oz dried radiatore or cascatelli pasta');
    expect(shared.amount).toEqual({ min: 8 });
    expect(shared.unit).toBe('oz');
    expect(shared.name).toBe('dried radiatore or cascatelli pasta');
    expect(shared.alternatives).toBeUndefined();
  });
});
