import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  destroyCachedPromptSessions,
  PromptApiModelNotReadyError,
} from '$lib/ai/prompt-api';
import { ImportError } from '$lib/import/gemini-http';
import {
  buildPromptApiRecipeSchema,
  extractRecipeWithPromptApi,
} from '$lib/import/prompt-api-import';

const SAMPLE_RECIPE_JSON = JSON.stringify({
  isRecipe: true,
  name: 'Brown Butter Sage Gnocchi',
  source: '',
  yieldText: '4 servings',
  difficulty: 'easy',
  equipment: ['Skillet', 'Saucepan'],
  groups: [
    {
      title: 'Boil & Sear',
      ingredients: ['1 lb potato gnocchi', '4 tbsp butter', '12 sage leaves'],
      procedureLines: [
        'Boil gnocchi 2 minutes until floating.',
        'Brown butter with sage 3 minutes and toss gnocchi.',
      ],
      activeMinutes: 8,
      inactiveMinutes: 2,
      restMinutes: 0,
    },
  ],
});

describe('buildPromptApiRecipeSchema', () => {
  it('uses standard JSON Schema without propertyOrdering or minItems and conditionally includes dishPhotoIndex with minimum -1', () => {
    const textSchema = buildPromptApiRecipeSchema(false);
    expect(JSON.stringify(textSchema)).not.toContain('propertyOrdering');
    expect(textSchema.additionalProperties).toBe(false);
    const textProps = textSchema.properties as Record<
      string,
      Record<string, unknown>
    >;
    expect(textProps.dishPhotoIndex).toBeUndefined();
    expect(textProps.groups.minItems).toBeUndefined();

    const scanSchema = buildPromptApiRecipeSchema(true);
    const scanProps = scanSchema.properties as Record<
      string,
      Record<string, unknown>
    >;
    expect(scanProps.dishPhotoIndex).toEqual({ type: 'integer', minimum: -1 });
    expect(scanSchema.required).toContain('dishPhotoIndex');
  });
});

describe('extractRecipeWithPromptApi', () => {
  const originalLM = globalThis.LanguageModel;

  afterEach(() => {
    destroyCachedPromptSessions();
    globalThis.LanguageModel = originalLM;
    vi.unstubAllGlobals();
  });

  it('rejects empty requests without invoking LanguageModel', async () => {
    const create = vi.fn();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    await expect(extractRecipeWithPromptApi({})).rejects.toMatchObject({
      name: 'ImportError',
      code: 'not_a_recipe',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('extracts pasted text offline with existingEquipment hint, fence stripping, and context shrinking', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    const destroy = vi.fn();
    const prompt = vi
      .fn()
      .mockResolvedValue(`\`\`\`json\n${SAMPLE_RECIPE_JSON}\n\`\`\``);
    const measureContextUsage = vi
      .fn()
      .mockResolvedValueOnce(5000)
      .mockResolvedValueOnce(800);
    const create = vi.fn().mockResolvedValue({
      contextWindow: 4096,
      contextUsage: 400,
      measureContextUsage,
      prompt,
      destroy,
    });

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    const equipment = Array.from({ length: 50 }, (_, i) => `Tool ${i}`);
    const result = await extractRecipeWithPromptApi({
      text: 'Brown butter sage gnocchi recipe. '.repeat(250),
      existingEquipment: equipment,
    });

    expect(result.name).toBe('Brown Butter Sage Gnocchi');
    expect(result.groups).toHaveLength(1);
    const promptText = prompt.mock.calls[0][0] as string;
    expect(promptText).toContain('Tool 39');
    expect(promptText).not.toContain('Tool 40');
    expect(measureContextUsage).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('uses two-step Prompt API for scan: unconstrained per-page OCR then structured text extraction with stage labels and [DISH_PHOTO] detection', async () => {
    const page0 = new Blob(['page0'], { type: 'image/jpeg' });
    const page1 = new Blob(['page1'], { type: 'image/jpeg' });

    const multimodalPrompt = vi
      .fn()
      .mockResolvedValueOnce('Brown Butter Sage Gnocchi\n1 lb potato gnocchi\nBoil 2 min.')
      .mockResolvedValueOnce('[DISH_PHOTO]');
    const textPrompt = vi.fn().mockResolvedValue(SAMPLE_RECIPE_JSON);

    const create = vi.fn().mockImplementation(async (opts?: LanguageModelCreateOptions) => {
      const isMultimodal = Boolean(
        opts?.expectedInputs?.some((i) => i.type === 'image'),
      );
      return {
        prompt: isMultimodal ? multimodalPrompt : textPrompt,
        destroy: vi.fn(),
      };
    });

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    const stages: string[] = [];
    const res = await extractRecipeWithPromptApi({
      images: [page0, page1],
      onStage: (label) => stages.push(label),
    });

    expect(stages).toEqual([
      'Reading page 1 of 2…',
      'Reading page 2 of 2…',
      'Preparing recipe…',
    ]);
    expect(multimodalPrompt).toHaveBeenCalledTimes(2);
    // Step 1 OCR calls NEVER pass responseConstraint
    expect(
      'responseConstraint' in
        ((multimodalPrompt.mock.calls[0][1] as Record<string, unknown>) ?? {}),
    ).toBe(false);
    const firstMsg = multimodalPrompt.mock.calls[0][0] as LanguageModelMessage[];
    expect(firstMsg[0].content).toEqual(
      expect.arrayContaining([{ type: 'image', value: page0 }]),
    );

    // Step 2 receives transcribed text (excluding [DISH_PHOTO]) and enforces schema with omitResponseConstraintInput
    expect(textPrompt).toHaveBeenCalledTimes(1);
    expect(textPrompt.mock.calls[0][0]).toContain('Brown Butter Sage Gnocchi');
    const step2Opts = textPrompt.mock.calls[0][1] as LanguageModelPromptOptions;
    expect(step2Opts.omitResponseConstraintInput).toBe(true);
    expect(res.name).toBe('Brown Butter Sage Gnocchi');
    expect(res.dishPhotoIndex).toBe(1);
  });

  it('strips stray [DISH_PHOTO] marker lines and uses explicit-section metadata+ingredient extraction for multi-section recipes', async () => {
    const multiSectionRecipe = `Herb Broth

BROTH
1 tbsp olive oil
4 cups water

GARNISH
2 tbsp chives

FOR THE BROTH: Heat oil in a heavy pot and simmer water 20 minutes.

TO COMPLETE: Ladle broth into bowls and top with chives.

MAKES 4 SERVINGS`;

    const textPrompt = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({
          isRecipe: true,
          name: 'Herb Broth',
          source: '',
          yieldText: '4 servings',
          difficulty: 'easy',
          equipment: ['Pot'],
          phaseTimes: [
            {
              title: 'Herb Broth',
              activeMinutes: 5,
              inactiveMinutes: 20,
              restMinutes: 0,
            },
            {
              title: 'To Complete',
              activeMinutes: 2,
              inactiveMinutes: 0,
              restMinutes: 0,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          I1: 'Herb Broth',
          I2: 'Herb Broth',
          I3: 'To Complete',
        }),
      );

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        prompt: textPrompt,
        destroy: vi.fn(),
      }),
    };

    const res = await extractRecipeWithPromptApi({ text: multiSectionRecipe });
    expect(textPrompt).toHaveBeenCalledTimes(2);
    expect(res.name).toBe('Herb Broth');
    expect(res.yieldText).toBe('4 servings');
    expect(res.groups).toHaveLength(2);
    expect(res.groups[0].title).toBe('Herb Broth');
    expect(res.groups[0].ingredients).toEqual([
      '1 tbsp olive oil',
      '4 cups water',
    ]);
    expect(res.groups[0].procedureLines).toEqual([
      'Heat oil in a heavy pot and simmer water 20 minutes.',
    ]);
    expect(res.groups[1].title).toBe('To Complete');
    expect(res.groups[1].ingredients).toEqual(['2 tbsp chives']);
    expect(res.groups[1].procedureLines).toEqual([
      'Ladle broth into bowls and top with chives.',
    ]);
  });

  it('reorders bulk-selected out-of-order scan pages before stitching sentences and extracting steps', async () => {
    const page2First = new Blob(['page2'], { type: 'image/png' });
    const page1Second = new Blob(['page1'], { type: 'image/png' });

    const multimodalPrompt = vi
      .fn()
      .mockResolvedValueOnce(
        'impurities from the broth.\n\nTO COMPLETE: Ladle into bowls and top with chives.\n\nMAKES 4 SERVINGS',
      )
      .mockResolvedValueOnce(
        'Herb Broth\n\nBROTH\n1 tbsp olive oil\n4 cups water\n\nGARNISH\n2 tbsp chives\n\nFOR THE BROTH: Heat oil and simmer water, straining out any',
      );

    const textPrompt = vi
      .fn()
      // 1. Page ordering call: P2 comes first, P1 comes second!
      .mockResolvedValueOnce(JSON.stringify({ pos1: 'P2', pos2: 'P1' }))
      // 2. Metadata + times call
      .mockResolvedValueOnce(
        JSON.stringify({
          isRecipe: true,
          name: 'Herb Broth',
          source: '',
          yieldText: '4 servings',
          difficulty: 'easy',
          equipment: ['Pot'],
          phaseTimes: [
            { title: 'Broth', activeMinutes: 5, inactiveMinutes: 20, restMinutes: 0 },
            { title: 'To Complete', activeMinutes: 2, inactiveMinutes: 0, restMinutes: 0 },
          ],
        }),
      )
      // 3. Ingredient assignment call
      .mockResolvedValueOnce(
        JSON.stringify({ I1: 'Broth', I2: 'Broth', I3: 'To Complete' }),
      );

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockImplementation(async (opts?: LanguageModelCreateOptions) => {
        const isMultimodal = Boolean(
          opts?.expectedInputs?.some((i) => i.type === 'image'),
        );
        return {
          prompt: isMultimodal ? multimodalPrompt : textPrompt,
          destroy: vi.fn(),
        };
      }),
    };

    const stages: string[] = [];
    const res = await extractRecipeWithPromptApi({
      images: [page2First, page1Second],
      onStage: (s) => stages.push(s),
    });

    expect(stages).toEqual([
      'Reading page 1 of 2…',
      'Reading page 2 of 2…',
      'Ordering pages…',
      'Preparing recipe…',
    ]);
    expect(res.groups.map((g) => g.title)).toEqual(['Broth', 'To Complete']);
    expect(res.groups[0].procedureLines[0]).toContain(
      'straining out any impurities from the broth.',
    );
    expect(res.groups[1].ingredients).toEqual(['2 tbsp chives']);
  });

  it('maps isRecipe:false, invalid JSON, quota, unavailable, abort, and rethrows PromptApiModelNotReadyError', async () => {
    const makeLm = (
      availability: LanguageModelAvailability,
      promptImpl: () => Promise<string>,
    ) => {
      globalThis.LanguageModel = {
        availability: vi.fn().mockResolvedValue(availability),
        create: vi.fn().mockResolvedValue({
          prompt: vi.fn().mockImplementation(promptImpl),
          destroy: vi.fn(),
        }),
      };
    };

    // isRecipe: false
    makeLm('available', async () =>
      JSON.stringify({
        isRecipe: false,
        name: '',
        source: '',
        yieldText: '',
        difficulty: 'easy',
        equipment: [],
        groups: [],
      }),
    );
    await expect(
      extractRecipeWithPromptApi({ text: 'Hello world' }),
    ).rejects.toMatchObject({ code: 'not_a_recipe' });

    // Invalid JSON
    makeLm('available', async () => 'not json at all');
    await expect(
      extractRecipeWithPromptApi({ text: 'Hello world' }),
    ).rejects.toMatchObject({
      code: 'invalid_response',
      message: 'Could not read a valid recipe.',
    });

    // QuotaExceededError (text vs scan)
    makeLm('available', async () => {
      throw new DOMException('Over quota', 'QuotaExceededError');
    });
    await expect(
      extractRecipeWithPromptApi({ text: 'Huge recipe' }),
    ).rejects.toMatchObject({
      code: 'quota_exceeded',
      message: 'Recipe text is too long for on-device AI. Shorten it.',
    });
    await expect(
      extractRecipeWithPromptApi({
        images: [new Blob(['x'], { type: 'image/jpeg' })],
      }),
    ).rejects.toMatchObject({
      code: 'quota_exceeded',
      message: 'Too many pages for on-device AI. Try fewer pages.',
    });

    // Unavailable
    makeLm('unavailable', async () => SAMPLE_RECIPE_JSON);
    await expect(
      extractRecipeWithPromptApi({ text: 'Pasta' }),
    ).rejects.toMatchObject({
      code: 'prompt_api_unavailable',
      message: 'On-device AI is unavailable.',
    });

    // Model evicted mid-session -> rethrows PromptApiModelNotReadyError untouched
    makeLm('downloadable', async () => SAMPLE_RECIPE_JSON);
    await expect(
      extractRecipeWithPromptApi({ text: 'Pasta' }),
    ).rejects.toBeInstanceOf(PromptApiModelNotReadyError);

    // AbortError
    const ac = new AbortController();
    ac.abort();
    makeLm('available', async () => SAMPLE_RECIPE_JSON);
    const err = await extractRecipeWithPromptApi({
      text: 'Pasta',
      signal: ac.signal,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(ImportError);
    expect((err as ImportError).code).toBe('aborted');
  });
});
