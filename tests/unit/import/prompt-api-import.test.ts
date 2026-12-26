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

const SAMPLE_RECIPE_TEXT = [
  'Brown Butter Sage Gnocchi',
  'Serves 4',
  '',
  '1 lb potato gnocchi',
  '4 tbsp butter',
  '12 sage leaves',
  '',
  'Boil salted water and cook gnocchi 2 minutes until floating.',
  'Brown butter with sage 3 minutes until nutty and crisp, then toss gnocchi to coat.',
].join('\n');

const SAMPLE_EXTRACTIVE_JSON = JSON.stringify({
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
      procedureLineIds: [6, 7],
      activeMinutes: 8,
      inactiveMinutes: 2,
      restMinutes: 0,
    },
  ],
});

describe('buildPromptApiRecipeSchema', () => {
  it('uses standard JSON Schema with integer procedureLineIds and no propertyOrdering or minItems', () => {
    const schema = buildPromptApiRecipeSchema();
    expect(JSON.stringify(schema)).not.toContain('propertyOrdering');
    expect(schema.additionalProperties).toBe(false);
    const props = schema.properties as Record<string, Record<string, unknown>>;
    expect(props.dishPhotoIndex).toBeUndefined();
    expect(props.groups.minItems).toBeUndefined();
    const groupProps = (
      props.groups.items as Record<string, Record<string, Record<string, unknown>>>
    ).properties;
    expect(groupProps.procedureLineIds).toEqual({
      type: 'array',
      items: { type: 'integer' },
    });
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

  it('extracts pasted text offline with numbered lines, verbatim procedure stitching, equipment hint, and context shrinking', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    const destroy = vi.fn();
    const prompt = vi
      .fn()
      .mockResolvedValue(`\`\`\`json\n${SAMPLE_EXTRACTIVE_JSON}\n\`\`\``);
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
      text: `${SAMPLE_RECIPE_TEXT}\n\n${'Extra background story note. '.repeat(200)}`,
      existingEquipment: equipment,
    });

    expect(result.name).toBe('Brown Butter Sage Gnocchi');
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].procedureLines).toEqual([
      'Boil salted water and cook gnocchi 2 minutes until floating.',
      'Brown butter with sage 3 minutes until nutty and crisp, then toss gnocchi to coat.',
    ]);
    const promptText = prompt.mock.calls[0][0] as string;
    expect(promptText).toContain('[1] Brown Butter Sage Gnocchi');
    expect(promptText).toContain('[6] Boil salted water');
    expect(promptText).toContain('Tool 39');
    expect(promptText).not.toContain('Tool 40');
    expect(measureContextUsage).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('uses two-step Prompt API for scan: unconstrained per-page OCR then extractive line-ID structuring with [DISH_PHOTO] detection', async () => {
    const page0 = new Blob(['page0'], { type: 'image/jpeg' });
    const page1 = new Blob(['page1'], { type: 'image/jpeg' });

    const multimodalPrompt = vi
      .fn()
      .mockResolvedValueOnce(SAMPLE_RECIPE_TEXT)
      .mockResolvedValueOnce('[DISH_PHOTO]');
    const textPrompt = vi.fn().mockResolvedValue(SAMPLE_EXTRACTIVE_JSON);

    const create = vi
      .fn()
      .mockImplementation(async (opts?: LanguageModelCreateOptions) => {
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
    expect(
      'responseConstraint' in
        ((multimodalPrompt.mock.calls[0][1] as Record<string, unknown>) ?? {}),
    ).toBe(false);

    expect(textPrompt).toHaveBeenCalledTimes(1);
    expect(textPrompt.mock.calls[0][0]).toContain('[1] Brown Butter Sage Gnocchi');
    const step2Opts = textPrompt.mock.calls[0][1] as LanguageModelPromptOptions;
    expect(step2Opts.omitResponseConstraintInput).toBe(true);
    expect(res.name).toBe('Brown Butter Sage Gnocchi');
    expect(res.groups[0].procedureLines).toEqual([
      'Boil salted water and cook gnocchi 2 minutes until floating.',
      'Brown butter with sage 3 minutes until nutty and crisp, then toss gnocchi to coat.',
    ]);
    expect(res.dishPhotoIndex).toBe(1);
  });

  it('maps isRecipe:false, invalid JSON, out-of-range line IDs, quota, unavailable, abort, and rethrows PromptApiModelNotReadyError', async () => {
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

    // Out-of-range procedureLineIds with no ingredients -> invalid_response
    makeLm('available', async () =>
      JSON.stringify({
        isRecipe: true,
        name: 'Broken',
        source: '',
        yieldText: '2 servings',
        difficulty: 'easy',
        equipment: [],
        groups: [
          {
            title: 'Cook',
            ingredients: [],
            procedureLineIds: [999],
            activeMinutes: 0,
            inactiveMinutes: 0,
            restMinutes: 0,
          },
        ],
      }),
    );
    await expect(
      extractRecipeWithPromptApi({ text: 'Single line recipe.' }),
    ).rejects.toMatchObject({ code: 'invalid_response' });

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
    makeLm('unavailable', async () => SAMPLE_EXTRACTIVE_JSON);
    await expect(
      extractRecipeWithPromptApi({ text: 'Pasta' }),
    ).rejects.toMatchObject({
      code: 'prompt_api_unavailable',
      message: 'On-device AI is unavailable.',
    });

    // Model evicted mid-session -> rethrows PromptApiModelNotReadyError untouched
    makeLm('downloadable', async () => SAMPLE_EXTRACTIVE_JSON);
    await expect(
      extractRecipeWithPromptApi({ text: 'Pasta' }),
    ).rejects.toBeInstanceOf(PromptApiModelNotReadyError);

    // AbortError
    const ac = new AbortController();
    ac.abort();
    makeLm('available', async () => SAMPLE_EXTRACTIVE_JSON);
    const err = await extractRecipeWithPromptApi({
      text: 'Pasta',
      signal: ac.signal,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(ImportError);
    expect((err as ImportError).code).toBe('aborted');
  });
});
