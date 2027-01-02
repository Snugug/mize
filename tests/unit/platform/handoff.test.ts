// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigatedTo: string[] = [];
const mergedArchives: unknown[] = [];

vi.mock('$lib/platform/features', async (importOriginal) => {
  const orig = await importOriginal<typeof import('$lib/platform/features')>();
  return {
    ...orig,
    FEATURE_BYOK_GEMINI: false,
    FEATURE_NATIVE_LLM: true,
    FEATURE_NATIVE_URL_FETCH: true,
    FEATURE_NATIVE_OCR_SCANNER: true,
    FEATURE_NATIVE_SHARE_TARGET: true,
    IS_NATIVE: true,
    IS_WEB: false,
    FEATURES: {
      ...orig.FEATURES,
      byokGemini: false,
      nativeLlm: true,
      nativeUrlFetch: true,
      nativeOcrScanner: true,
      nativeShareTarget: true,
    },
    isFeatureEnabled: (flag: string) => flag !== 'byokGemini',
  };
});

vi.mock('$lib/state/router.svelte', () => ({
  navigate: (path: string) => {
    navigatedTo.push(path);
  },
}));

vi.mock('$lib/state/cookbook.svelte', () => ({
  cookbook: { recipes: [], meals: [], ready: true, imageUrls: {} },
  loadCookbook: vi.fn(async () => {}),
}));

vi.mock('$lib/db/client', () => ({
  database: {
    mergeArchive: vi.fn(async (input: unknown) => {
      mergedArchives.push(input);
      return {
        recipesMerged: 2,
        mealsMerged: 0,
        imagesMerged: 0,
        groceryMerged: false,
        sessionsMerged: 0,
      };
    }),
  },
  onCookbookMutated: () => () => {},
}));

import {
  _resetHandoffsForTests,
  confirmPendingHandoffArchive,
  consumePendingHandoffRecipe,
  enqueueHandoffEnvelope,
  flushPendingNativeHandoffs,
  handoffState,
} from '$lib/platform/handoff';
import {
  _resetNativeRpcForTests,
  installNativeBridge,
} from '$lib/platform/native-rpc';
import { bytesToBase64 } from '$lib/sync/secret';

const VALID_LLM_RECIPE = JSON.stringify({
  isRecipe: true,
  name: 'Sourdough Focaccia',
  source: 'https://cooking.example.com/focaccia',
  yieldText: '12 squares',
  difficulty: 'medium',
  equipment: ['Baking sheet'],
  groups: [
    {
      title: 'Dough',
      ingredients: ['500 g flour', '400 g water'],
      procedureLines: ['Mix flour and water until shaggy and rest 30 minutes.'],
      activeMinutes: 10,
      inactiveMinutes: 30,
      restMinutes: 0,
    },
  ],
});

describe('native share handoff pipeline (platform/handoff.ts)', () => {
  let calls: Array<{ method: string; params: Record<string, unknown> }>;
  let llmAvail: 'available' | 'unavailable';
  let handler: (
    method: string,
    params: Record<string, unknown>,
  ) => { ok: boolean; value: unknown };

  beforeEach(() => {
    _resetNativeRpcForTests();
    _resetHandoffsForTests();
    navigatedTo.length = 0;
    mergedArchives.length = 0;
    calls = [];
    llmAvail = 'available';
    handler = (method, params) => {
      if (method === 'llm.availability') return { ok: true, value: llmAvail };
      if (method === 'llm.promptText') {
        const schema = params.responseSchema as
          | { properties?: Record<string, unknown> }
          | undefined;
        if (schema?.properties && 'I1' in schema.properties) {
          const assignments: Record<string, string> = {};
          for (const key of Object.keys(schema.properties)) {
            assignments[key] = 'Dough';
          }
          return { ok: true, value: { text: JSON.stringify(assignments) } };
        }
        return { ok: true, value: { text: VALID_LLM_RECIPE } };
      }
      if (method === 'net.fetchImage') {
        return {
          ok: true,
          value: {
            ok: true,
            base64: bytesToBase64(new Uint8Array([1, 2, 3, 4])),
            mimeType: 'image/jpeg',
            byteLength: 4,
          },
        };
      }
      return { ok: true, value: null };
    };

    const fakeWindow = window as Window;
    fakeWindow.MizeAndroidBridge = {
      postMessage: (json: string) => {
        const req = JSON.parse(json) as {
          id: string;
          method: string;
          params: Record<string, unknown>;
        };
        calls.push({ method: req.method, params: req.params });
        const reply = handler(req.method, req.params);
        fakeWindow.__mizeNativeCallback?.(req.id, reply.ok, reply.value);
      },
    };
    installNativeBridge();
  });

  afterEach(() => {
    delete (window as Window).MizeAndroidBridge;
    _resetNativeRpcForTests();
    _resetHandoffsForTests();
  });

  it('deduplicates envelopes by id across pull + push and stages scraped-page with best-effort photo', async () => {
    const envelope = {
      id: 'handoff-1',
      receivedAt: 1000,
      payload: {
        kind: 'scraped-page' as const,
        page: {
          url: 'https://cooking.example.com/focaccia',
          title: 'Sourdough Focaccia',
          originHost: 'cooking.example.com',
          structured: {
            name: 'Sourdough Focaccia',
            ingredients: ['500 g flour', '400 g water'],
            instructions: [{ steps: ['Mix and bake at 450F.'] }],
            equipment: ['Baking sheet'],
            keywords: [],
          },
          pageText: '',
          imageCandidates: ['https://cooking.example.com/hero.jpg'],
        },
      },
    };

    const baseHandler = handler;
    handler = (method, params) => {
      if (method === 'share.consumePendingHandoffs') {
        return { ok: true, value: { items: [envelope] } };
      }
      return baseHandler(method, params);
    };

    await flushPendingNativeHandoffs();
    const promptCountAfterPull = calls.filter(
      (c) => c.method === 'llm.promptText',
    ).length;
    expect(promptCountAfterPull).toBeGreaterThanOrEqual(1);

    // Duplicate push with the same ID must be ignored
    await enqueueHandoffEnvelope(envelope);
    expect(calls.filter((c) => c.method === 'llm.promptText')).toHaveLength(
      promptCountAfterPull,
    );

    expect(navigatedTo).toEqual(['/recipe/new']);
    const pending = consumePendingHandoffRecipe();
    expect(pending).not.toBeNull();
    expect(pending!.fields.name).toBe('Sourdough Focaccia');
    expect(pending!.fields.source).toBe('https://cooking.example.com/focaccia');
    expect(pending!.dishFile).toBeDefined();
  });

  it('shows clear notice and refuses raw fallback when LLM is unavailable for scraped-page', async () => {
    llmAvail = 'unavailable';
    await enqueueHandoffEnvelope({
      id: 'handoff-unavail',
      receivedAt: 1000,
      payload: {
        kind: 'scraped-page',
        page: {
          url: 'https://cooking.example.com/focaccia',
          title: 'Focaccia',
          originHost: 'cooking.example.com',
          structured: null,
          pageText: 'Raw recipe text',
          imageCandidates: [],
        },
      },
    });

    expect(handoffState.pendingImport).toBeNull();
    expect(navigatedTo).toEqual([]);
    expect(handoffState.error).toMatch(/on-device AI is not available/i);
  });

  it('falls back to net.captureAuthenticatedPage when net.fetchUrl returns needsAuth: true', async () => {
    const baseHandler = handler;
    handler = (method, params) => {
      if (method === 'net.fetchUrl') {
        return {
          ok: true,
          value: {
            ok: false,
            status: 403,
            finalUrl: 'https://cooking.example.com/login',
            contentType: 'text/html',
            html: '',
            needsAuth: true,
          },
        };
      }
      if (method === 'net.captureAuthenticatedPage') {
        return {
          ok: true,
          value: {
            cancelled: false,
            page: {
              url: 'https://cooking.example.com/focaccia',
              title: 'Sourdough Focaccia',
              originHost: 'cooking.example.com',
              structured: {
                name: 'Sourdough Focaccia',
                ingredients: ['500 g flour', '400 g water'],
                instructions: [{ steps: ['Mix and bake.'] }],
                equipment: [],
                keywords: [],
              },
              pageText: '',
              imageCandidates: [],
            },
          },
        };
      }
      return baseHandler(method, params);
    };

    await enqueueHandoffEnvelope({
      id: 'handoff-url-auth',
      receivedAt: 1001,
      payload: { kind: 'url', url: 'https://cooking.example.com/focaccia' },
    });

    expect(calls.map((c) => c.method)).toContain('net.fetchUrl');
    expect(calls.map((c) => c.method)).toContain('net.captureAuthenticatedPage');
    expect(navigatedTo).toEqual(['/recipe/new']);
    expect(consumePendingHandoffRecipe()?.fields.name).toBe(
      'Sourdough Focaccia',
    );
  });

  it('handles images handoff via scanner.ocrImages and attaches low-text dish photo', async () => {
    const baseHandler = handler;
    handler = (method, params) => {
      if (method === 'scanner.ocrImages') {
        return {
          ok: true,
          value: {
            pages: [
              { text: 'Sourdough Focaccia\n500 g flour\n400 g water\nMix and bake at 450F for 25 minutes.' },
              { text: '' }, // dish photo
            ],
          },
        };
      }
      return baseHandler(method, params);
    };

    const imgB64 = bytesToBase64(new Uint8Array([9, 8, 7]));
    await enqueueHandoffEnvelope({
      id: 'handoff-images',
      receivedAt: 1002,
      payload: {
        kind: 'images',
        images: [
          { base64: imgB64, mimeType: 'image/jpeg', filename: 'page1.jpg' },
          { base64: imgB64, mimeType: 'image/jpeg', filename: 'dish.jpg' },
        ],
      },
    });

    expect(calls.map((c) => c.method)).toContain('scanner.ocrImages');
    const staged = consumePendingHandoffRecipe();
    expect(staged?.fields.name).toBe('Sourdough Focaccia');
    expect(staged?.dishFile?.name).toBe('dish.jpg');
  });

  it('imports .mizerecipe into a new draft and merges .recipebook archives even when LLM is unavailable', async () => {
    llmAvail = 'unavailable';

    const singleFileContent = JSON.stringify({
      version: 1,
      recipes: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          updatedAt: 1000,
          name: 'Shared Soup',
          source: 'Grandma',
          yield: { min: 4, unit: 'servings' },
          difficulty: 'easy',
          equipment: ['Pot'],
          rating: 0,
          favorite: false,
          groups: [],
        },
      ],
      meals: [],
      images: [],
    });

    await enqueueHandoffEnvelope({
      id: 'handoff-mizerecipe',
      receivedAt: 1003,
      payload: {
        kind: 'file',
        filename: 'shared-soup.mizerecipe',
        content: singleFileContent,
      },
    });

    expect(navigatedTo).toEqual(['/recipe/new']);
    expect(consumePendingHandoffRecipe()?.fields.name).toBe('Shared Soup');

    const bookContent = JSON.stringify({
      version: 1,
      recipes: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          updatedAt: 1000,
          name: 'Recipe One',
          source: '',
          yield: { min: 2, unit: 'servings' },
          difficulty: 'easy',
          equipment: [],
          rating: 0,
          favorite: false,
          groups: [],
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          updatedAt: 1000,
          name: 'Recipe Two',
          source: '',
          yield: { min: 2, unit: 'servings' },
          difficulty: 'easy',
          equipment: [],
          rating: 0,
          favorite: false,
          groups: [],
        },
      ],
      meals: [],
      images: [],
    });

    await enqueueHandoffEnvelope({
      id: 'handoff-recipebook',
      receivedAt: 1004,
      payload: {
        kind: 'file',
        filename: 'backup.recipebook',
        content: bookContent,
      },
    });

    // Must stage for user confirmation rather than silently merging
    expect(mergedArchives).toHaveLength(0);
    expect(handoffState.pendingArchiveImport).not.toBeNull();
    expect(handoffState.pendingArchiveImport?.counts.recipes).toBe(2);

    await confirmPendingHandoffArchive();
    expect(handoffState.pendingArchiveImport).toBeNull();
    expect(mergedArchives).toHaveLength(1);
    expect(handoffState.notice).toMatch(/Imported cookbook:/i);
  });
});
