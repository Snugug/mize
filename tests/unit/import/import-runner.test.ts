import { afterEach, describe, expect, it, vi } from 'vitest';
import { destroyCachedPromptSessions } from '$lib/ai/prompt-api';
import { database } from '$lib/db/client';
import {
  checkImportCapabilities,
  executeRecipeImport,
  isPromptApiSupported,
  modalityForMode,
  resolveImportGate,
} from '$lib/import/import-runner';
import { resetKeyStoreMemory } from '$lib/import/key-store';

const VALID_PROMPT_API_JSON = JSON.stringify({
  isRecipe: true,
  name: 'Garlic Toast',
  source: '',
  yieldText: '2 servings',
  difficulty: 'easy',
  equipment: ['Skillet'],
  groups: [
    {
      title: 'Toast',
      ingredients: ['2 slices bread', '2 tbsp butter'],
      procedureLineIds: [2],
      activeMinutes: 2,
      inactiveMinutes: 4,
      restMinutes: 0,
    },
  ],
});

const VALID_GEMINI_JSON = JSON.stringify({
  isRecipe: true,
  name: 'Garlic Toast',
  source: '',
  yieldText: '2 servings',
  difficulty: 'easy',
  equipment: ['Skillet'],
  dishPhotoIndex: 1,
  groups: [
    {
      title: 'Toast',
      ingredients: ['2 slices bread', '2 tbsp butter'],
      procedureLines: ['Toast bread with butter 4 minutes.'],
      activeMinutes: 2,
      inactiveMinutes: 4,
      restMinutes: 0,
    },
  ],
});

describe('import-runner pure capability and gate helpers', () => {
  it('maps modes to modalities and classifies Prompt API support', () => {
    expect(modalityForMode('scan')).toBe('multimodal');
    expect(modalityForMode('text')).toBe('text');
    expect(modalityForMode('url')).toBeNull();
    expect(modalityForMode('file')).toBeNull();
    expect(modalityForMode('key')).toBeNull();

    expect(isPromptApiSupported('available')).toBe(true);
    expect(isPromptApiSupported('downloadable')).toBe(true);
    expect(isPromptApiSupported('downloading')).toBe(true);
    expect(isPromptApiSupported('unavailable')).toBe(false);
    expect(isPromptApiSupported('unsupported')).toBe(false);
  });

  it('resolves import gates across key, split capabilities, and download states', () => {
    // With API key saved -> always none
    for (const mode of ['file', 'url', 'scan', 'text', 'key'] as const) {
      expect(resolveImportGate(mode, true, 'unsupported', 'unsupported')).toBe(
        'none',
      );
    }

    // Without API key: File/Key never gated, Link always key-gated
    expect(resolveImportGate('file', false, 'available', 'available')).toBe('none');
    expect(resolveImportGate('key', false, 'available', 'available')).toBe('none');
    expect(resolveImportGate('url', false, 'available', 'available')).toBe('key');

    // Split capability: Text available, Scan unavailable
    expect(resolveImportGate('text', false, 'available', 'unavailable')).toBe('none');
    expect(resolveImportGate('scan', false, 'available', 'unavailable')).toBe('key');

    // Split capability: Text downloadable, Scan unavailable -> Scan stays key-gated
    expect(resolveImportGate('text', false, 'downloadable', 'unavailable')).toBe(
      'download',
    );
    expect(resolveImportGate('scan', false, 'downloadable', 'unavailable')).toBe(
      'key',
    );

    // Downloading states
    expect(resolveImportGate('scan', false, 'unsupported', 'downloading')).toBe(
      'download',
    );
    expect(resolveImportGate('text', false, 'unsupported', 'downloading')).toBe(
      'key',
    );
  });
});

describe('executeRecipeImport routing and dish photo selection', () => {
  const originalLM = globalThis.LanguageModel;

  afterEach(() => {
    destroyCachedPromptSessions();
    globalThis.LanguageModel = originalLM;
    vi.unstubAllGlobals();
  });

  it('routes to Gemini cloud when apiKey is present even if LanguageModel is available', async () => {
    const lmCreate = vi.fn();
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: lmCreate,
    };

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: VALID_GEMINI_JSON }] },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const stages: string[] = [];
    const result = await executeRecipeImport({
      mode: 'text',
      apiKey: 'AIzaSyTestKey1234567890',
      text: 'Toast bread with butter',
      fetchImpl: fetchMock as unknown as typeof fetch,
      onStage: (label) => stages.push(label),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lmCreate).not.toHaveBeenCalled();
    expect(result.fields.name).toBe('Garlic Toast');
    expect(stages).toEqual(['Reading recipe…']);
  });

  it('routes Text and Scan to on-device Prompt API when apiKey is absent and prioritizes explicit dish photo over dishPhotoIndex', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValue(new Error('node')),
    );
    const prompt = vi
      .fn()
      .mockImplementation(async (input: unknown) => {
        const isMultimodal = Array.isArray(input);
        if (!isMultimodal) return VALID_PROMPT_API_JSON;
        const textPart = (
          input[0] as { content: Array<{ type: string; value: unknown }> }
        ).content.find((p) => p.type === 'text');
        return String(textPart?.value ?? '').includes('page 2')
          ? '[DISH_PHOTO]'
          : 'Garlic Toast\nToast bread with butter 4 minutes.';
      });
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({ prompt, destroy: vi.fn() }),
    };

    const page0 = new File([new Uint8Array([1, 2])], 'p0.jpg', {
      type: 'image/jpeg',
    });
    const page1 = new File([new Uint8Array([3, 4])], 'p1.jpg', {
      type: 'image/jpeg',
    });
    const explicitDish = new File([new Uint8Array([5, 6])], 'dish.jpg', {
      type: 'image/jpeg',
    });

    // Without explicit dish photo -> falls back to pageFiles[dishPhotoIndex]
    const autoDish = await executeRecipeImport({
      mode: 'scan',
      pageFiles: [page0, page1],
    });
    expect(autoDish.fields.name).toBe('Garlic Toast');
    expect(autoDish.dishFile).toBe(page1);

    // With explicit dish photo -> uses explicit dish photo
    const manualDish = await executeRecipeImport({
      mode: 'scan',
      pageFiles: [page0, page1],
      dishPhotoFile: explicitDish,
    });
    expect(manualDish.dishFile).toBe(explicitDish);

    // URL without apiKey throws invalid_key
    await expect(
      executeRecipeImport({ mode: 'url', url: 'https://example.com/r' }),
    ).rejects.toMatchObject({ code: 'invalid_key' });
  });

  it('degrades cleanly to keyStatus none when IndexedDB secret lookup rejects', async () => {
    resetKeyStoreMemory();
    const hasSecretSpy = vi
      .spyOn(database, 'hasSecret')
      .mockRejectedValue(new Error('IDB blocked'));
    globalThis.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn(),
    };

    try {
      const caps = await checkImportCapabilities();
      expect(caps).toEqual({
        keyStatus: 'none',
        textAvailability: 'available',
        scanAvailability: 'available',
      });
    } finally {
      hasSecretSpy.mockRestore();
    }
  });
});
