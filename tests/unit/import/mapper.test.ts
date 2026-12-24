import { describe, expect, it } from 'vitest';
import { classifyTextInput } from '$lib/import/input';
import {
  mapExtractedToEditorInput,
  normalizeEquipmentItems,
  normalizeYieldInput,
  parseStructuredRecipe,
  reconcileGroupTimes,
} from '$lib/import/mapper';
import { EXTRACTED_RECIPE_SCHEMA, SYSTEM_INSTRUCTION } from '$lib/import/schema';
import { sumRecipeTimes } from '$lib/nlp';

describe('classifyTextInput', () => {
  it('classifies public http/https URLs as url', () => {
    expect(classifyTextInput('https://www.seriouseats.com/pasta-recipe')).toEqual({
      url: 'https://www.seriouseats.com/pasta-recipe',
    });
    expect(classifyTextInput('  http://example.org/soup?print=1#top  ')).toEqual({
      url: 'http://example.org/soup?print=1#top',
    });
  });

  it('treats localhost, multi-line content, and plain recipe text as text', () => {
    expect(classifyTextInput('http://localhost:5173/test')).toEqual({
      text: 'http://localhost:5173/test',
    });
    expect(classifyTextInput('2 tbsp butter\nMelt in skillet.')).toEqual({
      text: '2 tbsp butter\nMelt in skillet.',
    });
    expect(classifyTextInput('https://example.com/a\nextra notes')).toEqual({
      text: 'https://example.com/a\nextra notes',
    });
    expect(classifyTextInput('   ')).toEqual({});
  });
});

describe('strict responseSchema & parseStructuredRecipe', () => {
  it('enforces all core recipe and per-group timing fields as required with minItems: 1 and no paywall rules', () => {
    expect(EXTRACTED_RECIPE_SCHEMA.required).toEqual([
      'name',
      'source',
      'yieldText',
      'difficulty',
      'equipment',
      'groups',
    ]);
    expect(EXTRACTED_RECIPE_SCHEMA.properties.groups.minItems).toBe(1);
    expect(EXTRACTED_RECIPE_SCHEMA.properties.groups.items.required).toEqual([
      'title',
      'ingredients',
      'procedureLines',
      'activeMinutes',
      'inactiveMinutes',
      'restMinutes',
    ]);
    expect(
      EXTRACTED_RECIPE_SCHEMA.properties.groups.items.properties.procedureLines
        .minItems,
    ).toBe(1);
    expect(SYSTEM_INSTRUCTION).not.toMatch(/paywall|blocked/i);
  });

  it('decodes schema-enforced JSON including per-group timings and dishPhotoIndex', () => {
    const parsed = parseStructuredRecipe(
      JSON.stringify({
        name: "Pierre Franey's Creamed Spinach",
        source: 'https://cooking.nytimes.com/recipes/1154',
        yieldText: '4 servings',
        difficulty: 'easy',
        equipment: ['Colander', 'Food processor', 'Saucepan', 'Wire whisk'],
        dishPhotoIndex: 1,
        groups: [
          {
            title: 'Prep & Purée Spinach',
            ingredients: ['2 1/2 lb spinach'],
            procedureLines: [
              'Pick over and rinse spinach thoroughly.',
              'Blanch in boiling water 2 minutes, chill, press dry, and blend smooth.',
            ],
            activeMinutes: 11,
            inactiveMinutes: 2,
            restMinutes: 0,
          },
          {
            title: 'Cream Sauce & Finish',
            ingredients: ['1 tbsp butter', '1 tbsp flour', '1 cup milk'],
            procedureLines: [
              'Whisk flour into melted butter, whisk in milk, cook 5 minutes, and fold in spinach.',
            ],
            activeMinutes: 7,
            inactiveMinutes: 0,
            restMinutes: 0,
          },
        ],
      }),
    );
    expect(parsed?.name).toBe("Pierre Franey's Creamed Spinach");
    expect(parsed?.dishPhotoIndex).toBe(1);
    expect(parsed?.groups).toHaveLength(2);
    expect(parsed?.groups[0].activeMinutes).toBe(11);
    expect(parseStructuredRecipe('not json')).toBeNull();
  });
});

describe('reconcileGroupTimes', () => {
  it('preserves allocated prep time when prose only mentions a brief cook timer', () => {
    const times = reconcileGroupTimes(
      'Pick over spinach, blanch 2 minutes, chill, press dry, and blend smooth.',
      { activeMinutes: 11, inactiveMinutes: 2, restMinutes: 0 },
    );
    expect(times.active).toEqual({ minMinutes: 11 });
    expect(times.inactive).toEqual({ minMinutes: 2 });
    expect(times.manualFields?.active).toBe(true);
    expect(times.manualFields?.inactive).toBe(true);
  });

  it('keeps richer prose ranges when Gemini estimate falls within the range', () => {
    const times = reconcileGroupTimes(
      'Bake at 375°F for 45–55 minutes until golden.',
      { activeMinutes: 0, inactiveMinutes: 50, restMinutes: 0 },
    );
    expect(times.inactive).toEqual({ minMinutes: 45, maxMinutes: 55 });
    expect(times.manualFields).toBeUndefined();
  });
});

describe('normalizeYieldInput & mapExtractedToEditorInput', () => {
  it('normalizes natural-language yield prefixes cleanly', () => {
    expect(normalizeYieldInput('Serves 6')).toBe('6 servings');
    expect(normalizeYieldInput('Makes 12 cookies')).toBe('12 cookies');
    expect(normalizeYieldInput('Yield: 4-6 portions')).toBe('4–6 portions');
    expect(normalizeYieldInput('About 2 loaves')).toBe('2 loaves');
    expect(normalizeYieldInput('a big batch')).toBe('4 servings');
    expect(normalizeYieldInput(undefined)).toBe('4 servings');
  });

  it('normalizes equipment items by stripping filler/size adjectives, splitting alternatives, and deduplicating', () => {
    expect(
      normalizeEquipmentItems([
        'deep colander',
        '12-inch cast-iron skillet',
        'large heavy-bottomed saucepan',
        'wire whisk',
        'food processor or electric blender',
        'Saucepan (medium)',
        'Dutch oven',
      ]),
    ).toEqual([
      'Colander',
      'Cast-iron skillet',
      'Saucepan',
      'Whisk',
      'Food processor',
      'Blender',
      'Dutch oven',
    ]);
  });

  it('maps extracted groups and preserves full reconciled total time across phases', () => {
    const mapped = mapExtractedToEditorInput(
      {
        name: "Pierre Franey's Creamed Spinach",
        source: '',
        yieldText: 'Serves 4',
        difficulty: 'easy',
        equipment: ['Colander', 'Saucepan', 'saucepan'],
        groups: [
          {
            title: 'Prep & Purée Spinach',
            ingredients: ['2 1/2 lb spinach', '   '],
            procedureLines: [
              'Pick over and rinse spinach.',
              'Cook in boiling water 2 minutes, chill, press dry, and blend.',
            ],
            activeMinutes: 11,
            inactiveMinutes: 2,
            restMinutes: 0,
          },
          {
            title: 'Cream Sauce & Finish',
            ingredients: [
              '1 tbsp butter',
              '1 tbsp flour',
              '1 cup milk',
              '1/2 tsp freshly grated nutmeg',
            ],
            procedureLines: [
              'Melt butter, whisk in flour and milk, cook stirring 5 minutes, and stir in spinach.',
            ],
            activeMinutes: 7,
            inactiveMinutes: 0,
            restMinutes: 0,
          },
        ],
      },
      'https://cooking.nytimes.com/recipes/1154',
    );

    expect(mapped.name).toBe("Pierre Franey's Creamed Spinach");
    expect(mapped.source).toBe('https://cooking.nytimes.com/recipes/1154');
    expect(mapped.yieldInput).toBe('4 servings');
    expect(mapped.equipmentInput).toBe('Colander, Saucepan');
    expect(mapped.groups).toHaveLength(2);
    expect(mapped.groups[0].ingredients).toHaveLength(1);
    expect(mapped.groups[1].ingredients).toHaveLength(4);

    const totals = sumRecipeTimes(mapped.groups);
    expect(totals.active?.minMinutes).toBe(18);
    expect(totals.inactive?.minMinutes).toBe(2);
  });

  it('keeps URL as source even if Gemini returns an author name, while keeping author names for non-URL imports', () => {
    const base = {
      name: 'Fried Onion Strings',
      source: 'Jess Pryles',
      yieldText: '4 servings',
      difficulty: 'easy' as const,
      equipment: ['Dutch oven'],
      groups: [
        {
          title: 'Fry',
          ingredients: ['1 onion'],
          procedureLines: ['Fry until crisp.'],
          activeMinutes: 10,
          inactiveMinutes: 5,
          restMinutes: 0,
        },
      ],
    };

    const fromUrl = mapExtractedToEditorInput(
      base,
      'https://jesspryles.com/homemade-fried-onion-strings/',
    );
    expect(fromUrl.source).toBe(
      'https://jesspryles.com/homemade-fried-onion-strings/',
    );

    const fromBook = mapExtractedToEditorInput(base, '');
    expect(fromBook.source).toBe('Jess Pryles');
  });
});
