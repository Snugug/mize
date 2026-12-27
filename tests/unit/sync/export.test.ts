// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readArchive } from '$lib/sync/archive';

import type { CookSessionRecord } from '$lib/types';

const mockSessions: CookSessionRecord[] = [
  {
    key: 'meal:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:11111111-1111-4111-8111-111111111111',
    scale: 1,
    checkedIngredientIds: ['ing-1'],
    checkedGroupIds: ['g-brine:0', 'g-brine:1'],
    checkedShopKeys: [],
    updatedAt: 5000,
  },
];

vi.mock('$lib/db/client', () => ({
  database: {
    allRecipes: vi.fn(async () => []),
    allMeals: vi.fn(async () => []),
    allImageHashes: vi.fn(async () => []),
    getGroceryList: vi.fn(async () => undefined),
    allSessions: vi.fn(async () => mockSessions),
    getImagesByHashes: vi.fn(async () => []),
  },
}));

import { exportRecipeBook } from '$lib/sync/session.svelte';

const originalShare = Object.getOwnPropertyDescriptor(navigator, 'share');
const originalCanShare = Object.getOwnPropertyDescriptor(navigator, 'canShare');

function restoreNavigatorShare(): void {
  if (originalShare) {
    Object.defineProperty(navigator, 'share', originalShare);
  } else {
    Reflect.deleteProperty(navigator, 'share');
  }
  if (originalCanShare) {
    Object.defineProperty(navigator, 'canShare', originalCanShare);
  } else {
    Reflect.deleteProperty(navigator, 'canShare');
  }
}

afterEach(() => {
  restoreNavigatorShare();
  vi.restoreAllMocks();
});

describe('exportRecipeBook', () => {
  it('shares only the .recipebook file with no title/text/url so iOS does not save a second text file', async () => {
    const shareMock = vi.fn(async () => {});
    const canShareMock = vi.fn(() => true);
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: shareMock,
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: canShareMock,
    });

    await exportRecipeBook();

    expect(shareMock).toHaveBeenCalledTimes(1);
    const payload = (shareMock.mock.calls[0] as unknown as [ShareData])[0];
    expect(Object.keys(payload)).toEqual(['files']);
    expect(payload.title).toBeUndefined();
    expect(payload.text).toBeUndefined();
    expect(payload.url).toBeUndefined();
    expect(payload.files).toHaveLength(1);
    const file = payload.files![0];
    expect(file.name).toMatch(/^mize-cookbook-\d{4}-\d{2}-\d{2}\.recipebook$/);
    const archive = readArchive(await file.text());
    expect(archive.recipes).toEqual([]);
    expect(archive.sessions).toEqual(mockSessions);
  });

  it('does not fall back to a duplicate download when the user cancels the share sheet', async () => {
    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL');
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn(() => true),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn(async () => {
        throw new DOMException('Cancelled', 'AbortError');
      }),
    });

    await exportRecipeBook();

    expect(createObjectURLSpy).not.toHaveBeenCalled();
  });

  it('falls back to a single anchor download when Web Share file sharing is unavailable', async () => {
    Reflect.deleteProperty(navigator, 'share');
    Reflect.deleteProperty(navigator, 'canShare');

    const createObjectURLSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock-cookbook');
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    await exportRecipeBook();

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });
});
