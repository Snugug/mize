import { describe, expect, it } from 'vitest';
import { importRecipeText } from '$lib/nlp/import';

describe('importRecipeText', () => {
  it('imports Schema.org Recipe JSON-LD', () => {
    const json = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: 'Tamago-Style Egg Sandwiches',
      recipeYield: '4 sandwiches',
      recipeIngredient: ['8 large eggs', '2 tbsp mirin', '1 tbsp soy sauce'],
      recipeInstructions: [
        { '@type': 'HowToStep', text: 'Whisk eggs, mirin, and soy sauce for 2 minutes.' },
        { '@type': 'HowToStep', text: 'Bake for 30-40 minutes, then cool for 10 minutes.' },
      ],
    });
    const draft = importRecipeText(json);
    expect(draft.name).toBe('Tamago-Style Egg Sandwiches');
    expect(draft.yield).toEqual({ min: 4, unit: 'sandwiches' });
    expect(draft.groups.length).toBeGreaterThanOrEqual(2);
    expect(draft.groups[0].ingredients).toHaveLength(3);
    expect(draft.groups[1].times.inactive).toEqual({ minMinutes: 30, maxMinutes: 40 });
    expect(draft.groups[1].times.rest).toEqual({ minMinutes: 10 });
  });

  it('imports grouped Markdown tables (3-column or 2-column)', () => {
    const md = `# Brown Butter Dressing
Yield: 6-8 portions

| Ingredient | Amount | Procedure |
| --- | --- | --- |
| Mushroom stock | 4 cups | Simmer stock and dried mushrooms for 15 minutes. |
| Dried shiitake mushrooms | 5 | |
| Unsalted butter | 2 tbsp | Sauté onion for 4 minutes. |
| Large yellow onion | 1 | |
`;
    const draft = importRecipeText(md);
    expect(draft.name).toBe('Brown Butter Dressing');
    expect(draft.yield).toEqual({ min: 6, max: 8, unit: 'portions' });
    expect(draft.groups).toHaveLength(2);
    expect(draft.groups[0].ingredients).toHaveLength(2);
    expect(draft.groups[0].times.inactive).toEqual({ minMinutes: 15 });
    expect(draft.groups[1].ingredients).toHaveLength(2);
    expect(draft.groups[1].times.active).toEqual({ minMinutes: 4 });
  });

  it('imports plain text recipe with Ingredients and Instructions sections', () => {
    const text = `Simple Garlic Pasta
Yield: 2 servings

Ingredients:
8 oz spaghetti
4 cloves garlic, minced
3 tbsp olive oil

Instructions:
1. Boil spaghetti for 10 minutes.
2. Sauté garlic in olive oil for 2 minutes and toss with pasta.
`;
    const draft = importRecipeText(text);
    expect(draft.name).toBe('Simple Garlic Pasta');
    expect(draft.yield).toEqual({ min: 2, unit: 'servings' });
    expect(draft.groups).toHaveLength(2);
    expect(draft.groups[0].ingredients).toHaveLength(3);
  });
});
