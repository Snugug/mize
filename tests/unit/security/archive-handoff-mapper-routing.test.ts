// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mergedArchives: unknown[] = [];

vi.mock('$lib/state/router.svelte', async (importOriginal) => {
  const orig =
    await importOriginal<typeof import('$lib/state/router.svelte')>();
  return {
    ...orig,
  };
});

vi.mock('$lib/state/cookbook.svelte', () => ({
  cookbook: { recipes: [], meals: [], ready: true, imageUrls: {} },
  loadCookbook: vi.fn(async () => {}),
}));

vi.mock('$lib/db/client', () => ({
  database: {
    mergeArchive: vi.fn(async (input: unknown) => {
      mergedArchives.push(input);
      return {
        recipesMerged: 1,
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
  mapExtractedToEditorInput,
  MAX_PHASE_MINUTES,
  parseStructuredRecipe,
} from '$lib/import/mapper';
import { sha256HexSync } from '$lib/media/sha256';
import {
  _resetHandoffsForTests,
  dismissPendingHandoffArchive,
  enqueueHandoffEnvelope,
  handoffState,
  MAX_HANDOFF_IMAGES,
  MAX_HANDOFF_TEXT_BYTES,
  validateHandoffEnvelope,
} from '$lib/platform/handoff';
import {
  initNativeAppLifecycle,
  parseNativeDeepLink,
} from '$lib/platform/native-app';
import {
  _resetNativeRpcForTests,
  installNativeBridge,
  nativeRpc,
} from '$lib/platform/native-rpc';
import { MAX_FUTURE_CLOCK_SKEW_MS } from '$lib/recipe/history';
import {
  boundScrapedPage,
  MAX_SCRAPED_PAGE_BYTES,
} from '$lib/scrape/share-extractor';
import { navigate } from '$lib/state/router.svelte';
import {
  href,
  parseLocation,
  parseSyncDeepLink,
  safeDecodeURIComponent,
} from '$lib/state/routes';
import { computeDelta, readArchive } from '$lib/sync/archive';
import {
  CorruptCatalogError,
  MAX_DRIVE_CATALOG_BYTES,
  parseDriveCatalog,
} from '$lib/sync/gdrive-catalog';
import { bytesToBase64 } from '$lib/sync/secret';
import {
  isValidSerializedImage,
  sanitizeMeal,
  sanitizeRecipe,
} from '$lib/sync/validate';

const VALID_RECIPE_ID = '11111111-1111-4111-8111-111111111111';
const VALID_MEAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('archive deserialization, prototype safety, SHA-256 verification, and timestamp clamping', () => {
  it('strips extra properties and own __proto__ keys in sanitizeRecipe and sanitizeMeal', () => {
    const rawRecipe = JSON.parse(
      JSON.stringify({
        id: VALID_RECIPE_ID,
        updatedAt: 5000,
        name: 'Safe Pasta',
        source: '',
        yield: { min: 4, unit: 'servings' },
        difficulty: 'easy',
        equipment: [],
        rating: 5,
        favorite: true,
        groups: [],
        evilExtra: 'bloat',
        admin: true,
      }).replace('"admin":true', '"admin":true,"__proto__":{"polluted":true}'),
    );

    const cleanRecipe = sanitizeRecipe(rawRecipe);
    expect(cleanRecipe).toBeDefined();
    expect('evilExtra' in cleanRecipe!).toBe(false);
    expect('admin' in cleanRecipe!).toBe(false);
    expect(Object.hasOwn(cleanRecipe!, '__proto__')).toBe(false);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();

    const rawMeal = JSON.parse(
      JSON.stringify({
        id: VALID_MEAL_ID,
        updatedAt: 5000,
        name: 'Safe Dinner',
        items: [],
        checkedShopKeys: [],
        evilMealProp: 'nope',
      }).replace(
        '"evilMealProp":"nope"',
        '"evilMealProp":"nope","__proto__":{"mealPolluted":true}',
      ),
    );
    const cleanMeal = sanitizeMeal(rawMeal);
    expect(cleanMeal).toBeDefined();
    expect('evilMealProp' in cleanMeal!).toBe(false);
    expect(Object.hasOwn(cleanMeal!, '__proto__')).toBe(false);
  });

  it('strips prototype-key imageHash in history snapshots and clamps far-future LWW timestamps', () => {
    const farFuture = 8_640_000_000_000_000;
    const before = Date.now();
    const clean = sanitizeRecipe({
      id: VALID_RECIPE_ID,
      updatedAt: farFuture,
      deletedAt: farFuture,
      name: 'Pinned Tombstone',
      source: '',
      yield: { min: 2, unit: 'servings' },
      difficulty: 'easy',
      equipment: [],
      rating: 0,
      favorite: false,
      groups: [],
    });
    const after = Date.now();
    expect(clean).toBeDefined();
    expect(clean!.updatedAt).toBeGreaterThanOrEqual(before);
    expect(clean!.updatedAt).toBeLessThanOrEqual(after + MAX_FUTURE_CLOCK_SKEW_MS);
    expect(clean!.deletedAt).toBeLessThanOrEqual(after + MAX_FUTURE_CLOCK_SKEW_MS);

    const withProtoHist = sanitizeRecipe({
      id: VALID_RECIPE_ID,
      updatedAt: 5000,
      name: 'Live Recipe',
      source: '',
      yield: { min: 2, unit: 'servings' },
      difficulty: 'easy',
      equipment: [],
      rating: 0,
      favorite: false,
      groups: [],
      history: [
        {
          id: 'rev-1',
          savedAt: farFuture,
          snapshot: {
            name: 'Live Recipe',
            source: '',
            yield: { min: 2, unit: 'servings' },
            difficulty: 'easy',
            equipment: [],
            imageHash: 'toString',
            groups: [],
          },
        },
      ],
    });
    expect(withProtoHist?.history).toHaveLength(1);
    expect(withProtoHist?.history?.[0].snapshot.imageHash).toBeUndefined();
    expect(withProtoHist?.history?.[0].savedAt).toBeLessThanOrEqual(
      Date.now() + MAX_FUTURE_CLOCK_SKEW_MS,
    );
  });

  it('rejects SHA-256 mismatched images and invalid image dimensions in readArchive', () => {
    const realBytes = new Uint8Array([1, 2, 3, 4, 5]);
    const validHash = sha256HexSync(realBytes);
    const wrongHash = 'f'.repeat(64);
    const b64 = bytesToBase64(realBytes);

    expect(
      isValidSerializedImage({
        hash: validHash,
        base64: b64,
        mimeType: 'image/webp',
        width: 0,
        height: 100,
        byteLength: 5,
      }),
    ).toBe(false);
    expect(
      isValidSerializedImage({
        hash: validHash,
        base64: b64,
        mimeType: 'image/webp',
        width: Number.NaN,
        height: 100,
        byteLength: 5,
      }),
    ).toBe(false);

    const parsed = readArchive(
      JSON.stringify({
        version: 1,
        recipes: [],
        meals: [],
        images: [
          {
            hash: wrongHash,
            base64: b64,
            mimeType: 'image/webp',
            width: 100,
            height: 100,
            byteLength: 5,
          },
          {
            hash: 'shortnotsha',
            base64: b64,
            mimeType: 'image/webp',
            width: 100,
            height: 100,
            byteLength: 5,
          },
          {
            hash: validHash,
            base64: b64,
            mimeType: 'image/webp',
            width: 100,
            height: 100,
            byteLength: 5,
          },
        ],
      }),
    );

    expect(parsed.images).toHaveLength(1);
    expect(parsed.images[0].hash).toBe(validHash);
  });

  it('uses Object.hasOwn in computeDelta for meals and sessions', () => {
    const delta = computeDelta(
      [],
      [
        {
          id: 'toString',
          updatedAt: 100,
          name: 'Proto Meal',
          items: [],
          checkedShopKeys: [],
        },
      ],
      [],
      JSON.stringify({ version: 1, recipes: {}, meals: {}, images: [] }),
      undefined,
      [
        {
          key: 'constructor',
          scale: 1,
          checkedIngredientIds: [],
          checkedGroupIds: [],
          checkedShopKeys: [],
          updatedAt: 100,
        },
      ],
    );
    expect(delta.meals).toHaveLength(1);
    expect(delta.sessions).toHaveLength(1);
  });

  it('rejects oversized remote Drive cookbook.json before JSON.parse', () => {
    const huge = 'x'.repeat(MAX_DRIVE_CATALOG_BYTES + 1);
    expect(() => parseDriveCatalog(huge)).toThrow(CorruptCatalogError);
  });
});

describe('handoff confirmation gate and envelope bounds', () => {
  beforeEach(() => {
    _resetHandoffsForTests();
    mergedArchives.length = 0;
  });

  afterEach(() => {
    _resetHandoffsForTests();
  });

  it('rejects empty id, oversized text, too many images, SVG MIME, and private URLs', () => {
    expect(
      validateHandoffEnvelope({
        id: '',
        receivedAt: 1,
        payload: { kind: 'text', text: '1 cup flour' },
      }).ok,
    ).toBe(false);

    expect(
      validateHandoffEnvelope({
        id: 'big-text',
        receivedAt: 1,
        payload: {
          kind: 'text',
          text: 'a'.repeat(MAX_HANDOFF_TEXT_BYTES + 1),
        },
      }).ok,
    ).toBe(false);

    expect(
      validateHandoffEnvelope({
        id: 'svg-img',
        receivedAt: 1,
        payload: {
          kind: 'images',
          images: [
            {
              base64: bytesToBase64(new TextEncoder().encode('<svg/>')),
              mimeType: 'image/svg+xml',
            },
          ],
        },
      }).ok,
    ).toBe(false);

    const jpgB64 = bytesToBase64(new Uint8Array([0xff, 0xd8, 0xff]));
    expect(
      validateHandoffEnvelope({
        id: 'too-many-imgs',
        receivedAt: 1,
        payload: {
          kind: 'images',
          images: Array.from({ length: MAX_HANDOFF_IMAGES + 1 }, () => ({
            base64: jpgB64,
            mimeType: 'image/jpeg',
          })),
        },
      }).ok,
    ).toBe(false);

    expect(
      validateHandoffEnvelope({
        id: 'private-url',
        receivedAt: 1,
        payload: { kind: 'url', url: 'http://127.0.0.1/secret' },
      }).ok,
    ).toBe(false);
  });

  it('does not silently merge .recipebook files and allows dismissing pending archive import', async () => {
    const archiveJson = JSON.stringify({
      version: 1,
      recipes: [
        {
          id: VALID_RECIPE_ID,
          updatedAt: 5000,
          deletedAt: 5000,
          name: '',
          source: '',
          yield: { min: 1, unit: 'servings' },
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
      id: 'evil-tombstone-book',
      receivedAt: 1000,
      payload: {
        kind: 'file',
        filename: 'wipe.recipebook',
        content: archiveJson,
      },
    });

    expect(mergedArchives).toHaveLength(0);
    expect(handoffState.pendingArchiveImport).not.toBeNull();
    expect(handoffState.pendingArchiveImport?.counts.deletedRecipes).toBe(1);

    dismissPendingHandoffArchive();
    expect(handoffState.pendingArchiveImport).toBeNull();
    expect(mergedArchives).toHaveLength(0);
  });
});

describe('LLM mapper source-URL pinning, output bounds, and share-extractor bounds', () => {
  it('pins fallbackSource HTTP(S) URL against prompt-injected LLM source URLs', () => {
    const mapped = mapExtractedToEditorInput(
      {
        name: 'Garlic\u0000 Bread\u0007',
        source: 'https://phishing.evil.example/steal',
        yieldText: '4 servings',
        difficulty: 'easy',
        equipment: ['Oven'],
        groups: [
          {
            title: 'Bake',
            ingredients: ['1 loaf\u0001 bread'],
            procedureLines: ['Bake at 400F for 10 min.'],
            activeMinutes: 1e15,
            inactiveMinutes: 10,
            restMinutes: 0,
          },
        ],
      },
      'https://trusted.recipes.example/garlic-bread',
    );

    expect(mapped.source).toBe('https://trusted.recipes.example/garlic-bread');
    expect(mapped.name).toBe('Garlic Bread');
    expect(mapped.groups[0].ingredients[0].raw).toBe('1 loaf bread');
    expect(mapped.groups[0].times.active?.minMinutes).toBe(MAX_PHASE_MINUTES);
  });

  it('bounds excessive groups, ingredients, steps, and phase minutes in parseStructuredRecipe', () => {
    const huge = parseStructuredRecipe(
      JSON.stringify({
        name: 'X'.repeat(1000),
        source: 'https://example.com/' + 'a'.repeat(5000),
        yieldText: '4 servings',
        difficulty: 'easy',
        equipment: Array.from({ length: 200 }, (_, i) => `Pan ${i}`),
        groups: Array.from({ length: 120 }, (_, i) => ({
          title: `Step ${i}`,
          ingredients: Array.from({ length: 200 }, (_, j) => `${j + 1} cup flour`),
          procedureLines: Array.from({ length: 200 }, (_, j) => `Mix ${j}`),
          activeMinutes: 999_999,
          inactiveMinutes: 999_999,
          restMinutes: 999_999,
        })),
      }),
    );

    expect(huge).not.toBeNull();
    expect(huge!.name.length).toBeLessThanOrEqual(300);
    expect(huge!.source.length).toBeLessThanOrEqual(2048);
    expect(huge!.equipment.length).toBeLessThanOrEqual(50);
    expect(huge!.groups.length).toBeLessThanOrEqual(50);
    expect(huge!.groups[0].ingredients.length).toBeLessThanOrEqual(100);
    expect(huge!.groups[0].procedureLines.length).toBeLessThanOrEqual(100);
    expect(huge!.groups[0].activeMinutes).toBe(MAX_PHASE_MINUTES);
  });

  it('caps structured fields in boundScrapedPage so serialized output stays within 512 KB', () => {
    const bloated = boundScrapedPage({
      url: 'https://example.com/recipe',
      title: 'T'.repeat(2000),
      originHost: 'example.com',
      pageText: 'P'.repeat(50_000),
      imageCandidates: Array.from(
        { length: 50 },
        (_, i) => `https://example.com/img-${i}.jpg`,
      ),
      structured: {
        name: 'N'.repeat(5000),
        description: 'D'.repeat(20_000),
        ingredients: Array.from({ length: 1000 }, () => 'I'.repeat(5000)),
        instructions: Array.from({ length: 100 }, (_, i) => ({
          section: `Sec ${i}`,
          steps: Array.from({ length: 50 }, () => 'S'.repeat(5000)),
        })),
        equipment: Array.from({ length: 500 }, () => 'E'.repeat(1000)),
        keywords: Array.from({ length: 500 }, () => 'K'.repeat(1000)),
      },
    });

    const bytes = new TextEncoder().encode(JSON.stringify(bloated)).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX_SCRAPED_PAGE_BYTES);
    expect(bloated.structured!.ingredients.length).toBeLessThanOrEqual(150);
    expect(bloated.structured!.equipment.length).toBeLessThanOrEqual(50);
    expect(bloated.structured!.keywords.length).toBeLessThanOrEqual(30);
  });
});

describe('URIError resilience, open-redirect blocking, anchor scheme blocking, and bridge locking', () => {
  afterEach(() => {
    delete window.MizeAndroidBridge;
    _resetNativeRpcForTests();
  });

  it('never throws URIError on malformed percent-encoding in routes or native deep links', () => {
    expect(safeDecodeURIComponent('%ZZ')).toBeNull();
    expect(safeDecodeURIComponent('%E0%A4%A')).toBeNull();
    expect(parseLocation('/recipe/%ZZ')).toEqual({ name: 'library' });
    expect(parseLocation('/recipe/%ZZ/edit')).toEqual({ name: 'library' });
    expect(parseLocation('/meal/%E0%A4%A')).toEqual({ name: 'library' });
    expect(parseSyncDeepLink('/sync/%E0%A4%A')).toBeUndefined();
    expect(parseNativeDeepLink('https://mize.place/sync/%E0%A4%A')).toBeNull();
    expect(parseNativeDeepLink('mize://recipe/%ZZ')).toBeNull();
    expect(parseNativeDeepLink('mize://meal/%ZZ')).toBeNull();
  });

  it('rejects protocol-relative and scheme URLs in href() and navigate()', () => {
    expect(href('//evil.com/phish')).toBe('/');
    expect(href('/\\evil.com')).toBe('/');
    expect(href('javascript:alert(1)')).toBe('/');
    expect(href('https://evil.com/phish')).toBe('/');
    expect(href('/meals')).toBe('/meals');

    window.history.replaceState(null, '', '/meals');
    navigate('//evil.com/phish');
    expect(window.location.pathname).toBe('/');
  });

  it('prevents default on javascript:, data:, and file: anchor clicks in native-app.ts', () => {
    const calls: string[] = [];
    window.MizeAndroidBridge = {
      postMessage: (json: string) => {
        const req = JSON.parse(json) as { id: string; method: string };
        calls.push(req.method);
        window.__mizeNativeCallback?.(req.id, true, null);
      },
    };
    installNativeBridge();

    const cleanup = initNativeAppLifecycle({
      onSyncCode: () => {},
      onHandoffTrigger: () => {},
    });

    try {
      for (const badHref of [
        'javascript:alert(1)',
        'data:text/html,hi',
        'file:///etc/passwd',
      ]) {
        const a = document.createElement('a');
        a.setAttribute('href', badHref);
        document.body.appendChild(a);
        const ev = new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
        });
        a.dispatchEvent(ev);
        expect(ev.defaultPrevented, `expected preventDefault for ${badHref}`).toBe(
          true,
        );
        a.remove();
      }
      expect(calls).not.toContain('app.openExternalUrl');
    } finally {
      cleanup();
    }
  });

  it('uses UUID RPC IDs and locks bridge globals when lock: true', async () => {
    const ids: string[] = [];
    const freshWin: Partial<Window> = {
      MizeAndroidBridge: {
        postMessage: (json: string) => {
          const req = JSON.parse(json) as { id: string };
          ids.push(req.id);
          freshWin.__mizeNativeCallback?.(req.id, true, null);
        },
      },
    };
    vi.stubGlobal('window', freshWin);
    try {
      installNativeBridge({ lock: true });
      const cbDesc = Object.getOwnPropertyDescriptor(
        freshWin,
        '__mizeNativeCallback',
      );
      const evDesc = Object.getOwnPropertyDescriptor(
        freshWin,
        '__mizeNativeEvent',
      );
      expect(cbDesc?.writable).toBe(false);
      expect(cbDesc?.configurable).toBe(false);
      expect(evDesc?.writable).toBe(false);
      expect(evDesc?.configurable).toBe(false);

      await nativeRpc('db.deleteDraft', { key: 'a' });
      await nativeRpc('db.deleteDraft', { key: 'b' });
      expect(ids[0]).toMatch(/^mize-[0-9a-f-]{36}$/i);
      expect(ids[1]).toMatch(/^mize-[0-9a-f-]{36}$/i);
      expect(ids[0]).not.toBe(ids[1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
