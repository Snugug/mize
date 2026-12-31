import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createNativeDatabaseClient,
  deserializeImageRecord,
  serializeImageRecord,
} from '$lib/db/native-client';
import {
  _resetNativeRpcForTests,
  installNativeBridge,
} from '$lib/platform/native-rpc';
import type {
  ImageRecord,
  MergeSummary,
  RecipeRecord,
  SerializedImageRecord,
} from '$lib/types';

vi.mock('$lib/pwa/storage.svelte', () => ({
  isQuotaExceededError: (err: unknown) =>
    err instanceof Error && err.name === 'QuotaExceededError',
  reclaimSafeStorage: vi.fn(async (prune?: () => Promise<number>) => {
    if (prune) await prune();
    return true;
  }),
  refreshStorageEstimate: vi.fn(async () => null),
  storageState: {
    supported: true,
    persisted: true,
    usageBytes: 0,
    quotaBytes: 0,
    quotaError: false,
  },
}));

const sampleRecipe: RecipeRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  updatedAt: 1000,
  name: 'Roast Chicken',
  source: 'https://mize.place/test',
  yield: { min: 4, unit: 'servings' },
  difficulty: 'medium',
  equipment: ['Dutch oven'],
  rating: 5,
  favorite: true,
  groups: [],
};

describe('native SQLite DatabaseClient adapter (native-client)', () => {
  let calls: Array<{ method: string; params: Record<string, unknown> }>;
  let handler: (
    method: string,
    params: Record<string, unknown>,
  ) => { ok: boolean; value: unknown };

  beforeEach(() => {
    _resetNativeRpcForTests();
    calls = [];
    handler = () => ({ ok: true, value: null });

    const fakeWindow: Partial<Window> = {
      MizeAndroidBridge: {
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
      },
    };
    vi.stubGlobal('window', fakeWindow);
    installNativeBridge();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    _resetNativeRpcForTests();
  });

  it('converts ImageRecord.blob <-> SerializedImageRecord.base64 using raw RFC 4648 base64', async () => {
    const rawBytes = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 255]);
    const image: ImageRecord = {
      hash: 'a'.repeat(64),
      blob: new Blob([rawBytes], { type: 'image/webp' }),
      mimeType: 'image/webp',
      width: 640,
      height: 480,
      byteLength: rawBytes.byteLength,
    };

    const serialized = await serializeImageRecord(image);
    expect(serialized.base64).not.toContain('data:');
    expect(serialized.base64).not.toContain(',');
    expect(serialized.byteLength).toBe(rawBytes.byteLength);

    const restored = deserializeImageRecord(serialized);
    expect(restored.hash).toBe(image.hash);
    expect(restored.mimeType).toBe('image/webp');
    expect(new Uint8Array(await restored.blob.arrayBuffer())).toEqual(rawBytes);
  });

  it('converts wire null -> undefined, routes putImage/getImage, and fires notifyMutation appropriately', async () => {
    let mutations = 0;
    const db = createNativeDatabaseClient({
      notifyMutation: () => {
        mutations += 1;
      },
    });

    const storedImages = new Map<string, SerializedImageRecord>();
    handler = (method, params) => {
      if (method === 'db.getRecipe') return { ok: true, value: null };
      if (method === 'db.getSecret') return { ok: true, value: null };
      if (method === 'db.putImage') {
        const img = params.image as SerializedImageRecord;
        storedImages.set(img.hash, img);
        return { ok: true, value: null };
      }
      if (method === 'db.getImage') {
        return {
          ok: true,
          value: storedImages.get(String(params.hash)) ?? null,
        };
      }
      if (method === 'db.mergeArchive') {
        const summary: MergeSummary = {
          recipesMerged: 1,
          mealsMerged: 0,
          imagesMerged: 0,
          groceryMerged: false,
          sessionsMerged: 0,
        };
        return { ok: true, value: summary };
      }
      return { ok: true, value: null };
    };

    expect(await db.getRecipe('missing')).toBeUndefined();
    expect(await db.getSecret('missing')).toBeUndefined();

    await db.putRecipe(sampleRecipe);
    await db.deleteRecipe(sampleRecipe.id, 2000);
    await db.mergeArchive({ recipes: [sampleRecipe], meals: [], images: [] });
    expect(mutations).toBe(3);

    // mergeArchiveRemote MUST NOT fire notifyMutation
    await db.mergeArchiveRemote({
      recipes: [sampleRecipe],
      meals: [],
      images: [],
    });
    expect(mutations).toBe(3);

    // putImage / getImage round-trip without firing notifyMutation
    const hash = 'b'.repeat(64);
    await db.putImage({
      hash,
      blob: new Blob([new Uint8Array([10, 20, 30])], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      width: 100,
      height: 100,
      byteLength: 3,
    });
    expect(mutations).toBe(3);

    const fetched = await db.getImage(hash);
    expect(fetched).toBeDefined();
    expect(new Uint8Array(await fetched!.blob.arrayBuffer())).toEqual(
      new Uint8Array([10, 20, 30]),
    );
  });

  it('prunes orphan images and retries once on QUOTA_EXCEEDED write errors', async () => {
    let attempts = 0;
    let mutations = 0;
    const db = createNativeDatabaseClient({
      notifyMutation: () => {
        mutations += 1;
      },
    });

    handler = (method) => {
      if (method === 'db.putRecipe') {
        attempts += 1;
        if (attempts === 1) {
          return {
            ok: false,
            value: {
              code: 'QUOTA_EXCEEDED',
              name: 'QuotaExceededError',
              message: 'ENOSPC',
            },
          };
        }
        return { ok: true, value: null };
      }
      if (method === 'db.pruneOrphanImages') {
        return { ok: true, value: 3 };
      }
      return { ok: true, value: null };
    };

    await db.putRecipe(sampleRecipe);
    expect(attempts).toBe(2);
    expect(mutations).toBe(1);
    expect(calls.map((c) => c.method)).toEqual([
      'db.putRecipe',
      'db.pruneOrphanImages',
      'db.putRecipe',
    ]);
  });
});
