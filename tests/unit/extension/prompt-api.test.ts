import { afterEach, describe, expect, it, vi } from 'vitest';
import { groupScrapedRecipe } from '../../../extension/src/ai/group-recipe';
import {
  checkPromptApiAvailability,
  destroyCachedPromptSession,
  downloadPromptModel,
} from '../../../extension/src/ai/prompt-api';
import {
  mapStructuredFallback,
  NotARecipeError,
  PROMPT_API_RECIPE_SCHEMA,
} from '../../../extension/src/ai/recipe-schema';
import type { ScrapedPage } from '../../../extension/src/scrape/types';

const SAMPLE_SCRAPED: ScrapedPage = {
  url: 'https://example.com/recipes/garlic-noodles',
  title: 'Garlic Butter Noodles',
  originHost: 'example.com',
  structured: {
    name: 'Garlic Butter Noodles',
    yieldText: '4 servings',
    prepMinutes: 10,
    cookMinutes: 15,
    totalMinutes: 25,
    ingredients: [
      '1 lb spaghetti',
      '4 tbsp unsalted butter, divided',
      '6 cloves garlic, minced',
      '1/2 cup grated parmesan',
    ],
    instructions: [
      {
        section: 'Pasta',
        steps: [
          'Boil salted water and cook spaghetti until al dente, about 9 minutes.',
        ],
      },
      {
        section: 'Garlic Butter Sauce',
        steps: [
          'Melt 2 tbsp butter in a large skillet and sauté garlic for 2 minutes.',
          'Toss pasta with remaining 2 tbsp butter and parmesan.',
        ],
      },
    ],
    equipment: ['Large heavy-bottomed pot', '12-inch cast-iron skillet'],
    keywords: ['pasta'],
  },
  pageText: 'Garlic Butter Noodles recipe full text...',
  imageCandidates: ['https://example.com/noodles.jpg'],
};

const VALID_AI_JSON = JSON.stringify({
  isRecipe: true,
  name: 'Garlic Butter Noodles',
  yieldText: '4 servings',
  difficulty: 'easy',
  equipment: ['Large heavy-bottomed pot', 'Cast-iron skillet'],
  groups: [
    {
      title: 'Cook Pasta',
      ingredients: ['1 lb spaghetti'],
      procedureLines: [
        'Boil salted water and cook spaghetti 9 minutes until al dente.',
      ],
      activeMinutes: 3,
      inactiveMinutes: 9,
      restMinutes: 0,
    },
    {
      title: 'Garlic Butter Sauce',
      ingredients: [
        '4 tbsp unsalted butter',
        '6 cloves garlic, minced',
        '1/2 cup grated parmesan',
      ],
      procedureLines: [
        'Melt half the butter in a cast-iron skillet and sauté garlic for 2 minutes.',
        'Toss pasta with remaining butter and parmesan until glossy.',
      ],
      activeMinutes: 10,
      inactiveMinutes: 3,
      restMinutes: 0,
    },
  ],
});

describe('PROMPT_API_RECIPE_SCHEMA', () => {
  it('uses standard JSON Schema without Gemini-only propertyOrdering or minItems on groups/procedureLines', () => {
    const serialized = JSON.stringify(PROMPT_API_RECIPE_SCHEMA);
    expect(serialized).not.toContain('propertyOrdering');
    const props = PROMPT_API_RECIPE_SCHEMA.properties as Record<
      string,
      Record<string, unknown>
    >;
    expect(props.groups.minItems).toBeUndefined();
    const itemProps = (
      props.groups.items as Record<
        string,
        Record<string, Record<string, unknown>>
      >
    ).properties;
    expect(itemProps.procedureLines.minItems).toBeUndefined();
  });
});

describe('Prompt API availability and grouping', () => {
  const originalLM = globalThis.LanguageModel;

  afterEach(() => {
    destroyCachedPromptSession();
    globalThis.LanguageModel = originalLM;
  });

  it('reports all 5 availability states and passes expectedInputs/expectedOutputs to availability()', async () => {
    globalThis.LanguageModel = undefined;
    expect(await checkPromptApiAvailability()).toBe('unsupported');

    for (const status of [
      'available',
      'downloadable',
      'downloading',
      'unavailable',
    ] as const) {
      const availability = vi.fn().mockResolvedValue(status);
      globalThis.LanguageModel = {
        availability,
        create: vi.fn(),
      };
      expect(await checkPromptApiAvailability()).toBe(status);
      expect(availability).toHaveBeenCalledWith({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      });
    }
  });

  it('passes MODEL_IO and clamped temperature+topK to create() without signal, passes signal to prompt(), and destroys session', async () => {
    const destroy = vi.fn();
    const prompt = vi
      .fn()
      .mockResolvedValue(`\`\`\`json\n${VALID_AI_JSON}\n\`\`\``);
    const create = vi.fn().mockResolvedValue({
      contextWindow: 4096,
      contextUsage: 400,
      measureContextUsage: vi.fn().mockResolvedValue(300),
      prompt,
      destroy,
    });
    const params = vi.fn().mockResolvedValue({
      defaultTopK: 3,
      maxTopK: 128,
      defaultTemperature: 1,
      maxTemperature: 2,
    });

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      params,
      create,
    };

    const ac = new AbortController();
    const result = await groupScrapedRecipe(SAMPLE_SCRAPED, {
      signal: ac.signal,
    });

    const createOpts = create.mock.calls[0][0] as Record<string, unknown>;
    expect(createOpts).toEqual(
      expect.objectContaining({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
        temperature: 0.2,
        topK: 3,
      }),
    );
    expect('signal' in createOpts).toBe(false);
    expect(prompt).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        responseConstraint: PROMPT_API_RECIPE_SCHEMA,
        signal: ac.signal,
      }),
    );
    expect(destroy).toHaveBeenCalledTimes(1);

    expect(result.name).toBe('Garlic Butter Noodles');
    expect(result.source).toBe('https://example.com/recipes/garlic-noodles');
    expect(result.yieldInput).toBe('4 servings');
    expect(result.equipmentInput).toBe('Pot, Cast-iron skillet');
    expect(result.groups).toHaveLength(2);
    expect(result.groups[0].ingredients[0].canonicalKey).toBe('spaghetti');
    expect(result.groups[1].ingredients).toHaveLength(3);
  });

  it('reuses base session via clone() across repeated scrapes and destroys clones + base cleanly', async () => {
    const baseDestroy = vi.fn();
    const cloneDestroys: ReturnType<typeof vi.fn>[] = [];
    const clone = vi.fn().mockImplementation(async () => {
      const destroy = vi.fn();
      cloneDestroys.push(destroy);
      return {
        prompt: vi.fn().mockResolvedValue(VALID_AI_JSON),
        destroy,
      };
    });
    const create = vi.fn().mockResolvedValue({
      prompt: vi.fn(),
      clone,
      destroy: baseDestroy,
    });

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    };

    await groupScrapedRecipe(SAMPLE_SCRAPED);
    await groupScrapedRecipe(SAMPLE_SCRAPED);

    expect(create).toHaveBeenCalledTimes(1);
    expect(clone).toHaveBeenCalledTimes(2);
    expect(cloneDestroys).toHaveLength(2);
    expect(cloneDestroys[0]).toHaveBeenCalledTimes(1);
    expect(cloneDestroys[1]).toHaveBeenCalledTimes(1);
    expect(baseDestroy).not.toHaveBeenCalled();

    destroyCachedPromptSession();
    expect(baseDestroy).toHaveBeenCalledTimes(1);
  });

  it('omits both temperature and topK when LanguageModel.params() returns null', async () => {
    const destroy = vi.fn();
    const create = vi.fn().mockResolvedValue({
      prompt: vi.fn().mockResolvedValue(VALID_AI_JSON),
      destroy,
    });
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      params: vi.fn().mockResolvedValue(null),
      create,
    };

    await groupScrapedRecipe(SAMPLE_SCRAPED);
    const opts = create.mock.calls[0][0] as Record<string, unknown>;
    expect('temperature' in opts).toBe(false);
    expect('topK' in opts).toBe(false);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('emits download progress 0..100% and surfaces NotAllowedError cleanly', async () => {
    const destroy = vi.fn();
    const progress: number[] = [];
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('downloadable'),
      create: vi.fn().mockImplementation(async (opts) => {
        const monitor = new EventTarget();
        opts?.monitor?.(monitor as LanguageModelCreateMonitor);
        const ev = new Event('downloadprogress') as Event & {
          loaded: number;
          total: number;
        };
        Object.assign(ev, { loaded: 0.5, total: 1 });
        monitor.dispatchEvent(ev);
        return { prompt: vi.fn(), destroy };
      }),
    };

    await downloadPromptModel({ onProgress: (pct) => progress.push(pct) });
    expect(progress).toEqual([50]);
    expect(destroy).toHaveBeenCalledTimes(1);

    const notAllowed = new DOMException(
      'Requires user gesture',
      'NotAllowedError',
    );
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('downloading'),
      create: vi.fn().mockRejectedValue(notAllowed),
    };
    await expect(downloadPromptModel()).rejects.toThrow(
      /Requires user gesture/,
    );
  });

  it('throws NotARecipeError when model returns isRecipe: false and destroys session', async () => {
    const destroy = vi.fn();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn().mockResolvedValue(
          JSON.stringify({
            isRecipe: false,
            name: '',
            yieldText: '',
            difficulty: 'easy',
            equipment: [],
            groups: [],
          }),
        ),
        destroy,
      }),
    };

    await expect(groupScrapedRecipe(SAMPLE_SCRAPED)).rejects.toBeInstanceOf(
      NotARecipeError,
    );
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('shrinks prompt to fit Chrome 148 contextWindow/contextUsage and retries once on QuotaExceededError', async () => {
    const destroy = vi.fn();
    const quotaErr = new DOMException(
      'Prompt exceeds quota',
      'QuotaExceededError',
    );
    const prompt = vi
      .fn()
      .mockRejectedValueOnce(quotaErr)
      .mockResolvedValueOnce(VALID_AI_JSON);
    const measureContextUsage = vi
      .fn()
      .mockResolvedValueOnce(3000)
      .mockResolvedValueOnce(800);

    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 2600,
        contextUsage: 400,
        measureContextUsage,
        prompt,
        destroy,
      }),
    };

    const bigUnstructured: ScrapedPage = {
      ...SAMPLE_SCRAPED,
      structured: null,
      pageText: 'Cook pasta with garlic and butter. '.repeat(300),
    };

    const result = await groupScrapedRecipe(bigUnstructured);
    expect(result.name).toBe('Garlic Butter Noodles');
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(prompt.mock.calls[1][0].length).toBeLessThan(
      prompt.mock.calls[0][0].length,
    );
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('surfaces an actionable message when QuotaExceededError persists after retry', async () => {
    const destroy = vi.fn();
    const quotaErr = new DOMException(
      'Prompt exceeds quota',
      'QuotaExceededError',
    );
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn().mockRejectedValue(quotaErr),
        destroy,
      }),
    };

    await expect(groupScrapedRecipe(SAMPLE_SCRAPED)).rejects.toThrow(
      /too long for on-device AI/i,
    );
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('maps structured JSON-LD fallback cleanly when Prompt API is unavailable', () => {
    const fallback = mapStructuredFallback(SAMPLE_SCRAPED);
    expect(fallback.name).toBe('Garlic Butter Noodles');
    expect(fallback.source).toBe('https://example.com/recipes/garlic-noodles');
    expect(fallback.yieldInput).toBe('4 servings');
    expect(fallback.groups).toHaveLength(2);
    expect(fallback.groups[0].title).toBe('Pasta');
    expect(fallback.groups[0].ingredients).toHaveLength(4);
    expect(fallback.groups[1].title).toBe('Garlic Butter Sauce');
  });
});
