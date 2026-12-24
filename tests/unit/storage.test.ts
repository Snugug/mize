import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDatabase } from '$lib/db/idb';
import * as ops from '$lib/db/operations';
import {
  ensurePersistentStorage,
  isQuotaExceededError,
  reclaimSafeStorage,
  storageState,
} from '$lib/pwa/storage.svelte';

const originalStorageDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  'storage',
);

function mockStorage(impl: Partial<StorageManager>): void {
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: impl,
  });
}

beforeEach(async () => {
  await resetDatabase();
  storageState.persisted = false;
  storageState.usageBytes = null;
  storageState.quotaBytes = null;
  storageState.quotaError = false;
});

afterEach(() => {
  if (originalStorageDescriptor) {
    Object.defineProperty(navigator, 'storage', originalStorageDescriptor);
  }
  vi.restoreAllMocks();
});

describe('persistent storage and quota management', () => {
  it('requests persistence, updates estimate, and retries after an initial denial', async () => {
    const persisted = vi.fn().mockResolvedValue(false);
    const persist = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const estimate = vi.fn().mockResolvedValue({
      usage: 2_500_000,
      quota: 500_000_000,
    });
    mockStorage({ persisted, persist, estimate });

    expect(await ensurePersistentStorage()).toBe(false);
    expect(storageState.persisted).toBe(false);
    expect(storageState.usageBytes).toBe(2_500_000);
    expect(storageState.quotaBytes).toBe(500_000_000);

    // Later attempt after install/engagement succeeds and caches granted state
    expect(await ensurePersistentStorage()).toBe(true);
    expect(storageState.persisted).toBe(true);
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it('prunes only unreferenced image blobs while preserving live recipe and draft images', async () => {
    const makeImg = (hash: string) => ({
      hash,
      mimeType: 'image/webp',
      blob: new Blob(['data'], { type: 'image/webp' }),
      width: 100,
      height: 100,
      byteLength: 4,
    });

    await ops.putImage(makeImg('keep-recipe'));
    await ops.putImage(makeImg('keep-draft'));
    await ops.putImage(makeImg('orphan-1'));

    await ops.putRecipe({
      id: 'r1',
      updatedAt: Date.now(),
      name: 'Soup',
      source: '',
      yield: { min: 4, unit: 'servings' },
      difficulty: 'easy',
      equipment: [],
      rating: 0,
      favorite: false,
      imageHash: 'keep-recipe',
      groups: [],
    });

    await ops.putDraft({
      key: 'recipe:new',
      updatedAt: Date.now(),
      name: 'Draft',
      source: '',
      yieldInput: '2',
      difficulty: 'easy',
      equipmentInput: '',
      rating: 0,
      favorite: false,
      imageHash: 'keep-draft',
      groups: [],
    });

    const removed = await ops.pruneOrphanImages();
    expect(removed).toBe(1);
    expect(await ops.allImageHashes()).toEqual(['keep-draft', 'keep-recipe']);
  });

  it('detects QuotaExceededError variants and reclaims safe storage', async () => {
    expect(isQuotaExceededError(new DOMException('full', 'QuotaExceededError'))).toBe(true);
    expect(isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true);
    expect(isQuotaExceededError({ code: 22 })).toBe(true);
    expect(isQuotaExceededError(new Error('network error'))).toBe(false);

    mockStorage({
      persisted: vi.fn().mockResolvedValue(false),
      persist: vi.fn().mockResolvedValue(true),
      estimate: vi.fn().mockResolvedValue({ usage: 1000, quota: 100_000 }),
    });
    const prune = vi.fn().mockResolvedValue(2);
    expect(await reclaimSafeStorage(prune)).toBe(true);
    expect(prune).toHaveBeenCalledOnce();
  });
});
