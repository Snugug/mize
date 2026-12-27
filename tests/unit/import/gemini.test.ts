import { describe, expect, it, vi } from 'vitest';
import {
  extractRecipeWithGemini,
  GEMINI_MODEL,
  ImportError,
} from '$lib/import/gemini';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_RECIPE = {
  name: 'Garlic Toast',
  source: '',
  yieldText: '4 slices',
  difficulty: 'easy',
  equipment: ['Sheet pan'],
  groups: [
    {
      title: 'Toast',
      ingredients: ['4 slices sourdough bread', '2 tbsp butter'],
      procedureLines: ['Bake at 400F for 8 minutes until golden.'],
      activeMinutes: 2,
      inactiveMinutes: 8,
      restMinutes: 0,
    },
  ],
};

describe('extractRecipeWithGemini', () => {
  it('sends x-goog-api-key header, strict schema, Medium thinking, and ignores thought parts', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, text: 'Let me think {not json}...' },
                { text: JSON.stringify(SAMPLE_RECIPE) },
              ],
            },
          },
        ],
      }),
    );

    const res = await extractRecipeWithGemini({
      apiKey: 'AIzaTestKey1234567890',
      text: 'Toast 4 slices of sourdough with 2 tbsp butter at 400F for 8 min.',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.name).toBe('Garlic Toast');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(GEMINI_MODEL).toBe('gemini-helium');
    expect(url).toContain('/gemini-helium:generateContent');
    expect(url).not.toContain('AIzaTestKey');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe(
      'AIzaTestKey1234567890',
    );
    const sent = JSON.parse(String(init.body));
    expect(sent.generationConfig.responseMimeType).toBe('application/json');
    expect(sent.generationConfig.responseSchema.required).toContain('groups');
    expect(sent.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'MEDIUM',
    });
    expect(sent.tools).toBeUndefined();
  });

  it('combines url_context + strict responseSchema in 1 call on Gemini Helium and uses retrieved URL as source', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            urlContextMetadata: {
              urlMetadata: [
                {
                  retrievedUrl: 'https://example.com/garlic-toast/',
                  urlRetrievalStatus: 'URL_RETRIEVAL_STATUS_SUCCESS',
                },
              ],
            },
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    ...SAMPLE_RECIPE,
                    source: 'Jane Doe',
                  }),
                },
              ],
            },
          },
        ],
      }),
    );

    const res = await extractRecipeWithGemini({
      apiKey: 'AIzaTestKey1234567890',
      url: 'https://example.com/garlic-toast',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.name).toBe('Garlic Toast');
    expect(res.source).toBe('https://example.com/garlic-toast/');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    const sent = JSON.parse(String(init.body));
    expect(sent.tools).toEqual([{ url_context: {} }]);
    expect(sent.generationConfig.responseMimeType).toBe('application/json');
    expect(sent.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'MEDIUM',
    });
  });

  it('reports blocked_url when Google url_context fetcher reports failure and no photos exist', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            url_context_metadata: {
              url_metadata: [
                { url_retrieval_status: 'URL_RETRIEVAL_STATUS_ERROR' },
              ],
            },
            content: { parts: [{ text: '{}' }] },
          },
        ],
      }),
    );

    await expect(
      extractRecipeWithGemini({
        apiKey: 'AIzaTestKey1234567890',
        url: 'https://example.com/unreachable-recipe',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'blocked_url' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('classifies invalid_key, rate_limited, RECITATION, and scrubs apiKey from api_error', async () => {
    const invalidKeyFetch = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            code: 400,
            message: 'API key not valid.',
            details: [{ reason: 'API_KEY_INVALID' }],
          },
        },
        400,
      ),
    );
    await expect(
      extractRecipeWithGemini({
        apiKey: 'AIzaBadKey1234567890',
        text: 'Flour and water',
        fetchImpl: invalidKeyFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'invalid_key' });

    const generic400Fetch = vi.fn(async () =>
      jsonResponse(
        { error: { code: 400, message: 'Bad image for AIzaLeakKey999999' } },
        400,
      ),
    );
    try {
      await extractRecipeWithGemini({
        apiKey: 'AIzaLeakKey999999',
        text: 'Flour and water',
        fetchImpl: generic400Fetch as unknown as typeof fetch,
      });
    } catch (err) {
      expect(err).toBeInstanceOf(ImportError);
      expect((err as ImportError).code).toBe('api_error');
      expect((err as ImportError).message).not.toContain('AIzaLeakKey999999');
    }

    const rateLimitFetch = vi.fn(async () => jsonResponse({}, 429));
    await expect(
      extractRecipeWithGemini({
        apiKey: 'AIzaTestKey1234567890',
        text: 'Flour and water',
        fetchImpl: rateLimitFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'rate_limited' });

    const recitationFetch = vi.fn(async () =>
      jsonResponse({
        candidates: [{ finishReason: 'RECITATION', content: { parts: [] } }],
      }),
    );
    await expect(
      extractRecipeWithGemini({
        apiKey: 'AIzaTestKey1234567890',
        text: 'Book excerpt',
        fetchImpl: recitationFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'content_blocked' });
  });

  it('instructs Gemini Helium not to summarize or omit recipe details in system prompt, schema, and user prompts', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: JSON.stringify(SAMPLE_RECIPE) }] },
          },
        ],
      }),
    );

    await extractRecipeWithGemini({
      apiKey: 'AIzaTestKey1234567890',
      url: 'https://example.com/garlic-toast',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const sent = JSON.parse(String(init.body));
    const sysText = String(sent.systemInstruction.parts[0].text);
    const userText = String(sent.contents[0].parts[0].text);
    const procDesc = String(
      sent.generationConfig.responseSchema.properties.groups.items.properties
        .procedureLines.description,
    );

    expect(sysText).toMatch(/Do NOT summarize, condense/i);
    expect(sysText).toMatch(/Preserve EVERY technique/i);
    expect(sysText).not.toMatch(/crisp, logical action lines/i);
    expect(procDesc).toMatch(/without summarizing, condensing, or omitting/i);
    expect(procDesc).not.toMatch(/^Concise /i);
    expect(userText).toMatch(/without summarizing or omitting/i);
  });
});
