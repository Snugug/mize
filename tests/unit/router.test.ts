import { afterEach, describe, expect, it, vi } from 'vitest';
import { initRouter, router } from '$lib/state/router.svelte';
import { parseLocation } from '$lib/state/routes';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Navigation API path router parsing', () => {
  it('parses root, recipes, meals, query modes, and sync deep links without hashes', () => {
    expect(parseLocation('/')).toEqual({ name: 'library' });
    expect(parseLocation('/recipe/new')).toEqual({ name: 'recipe-new' });
    expect(parseLocation('/recipe/abc-123')).toEqual({
      name: 'recipe-detail',
      id: 'abc-123',
      mode: 'cook',
    });
    expect(parseLocation('/recipe/abc-123', '?mode=shop')).toEqual({
      name: 'recipe-detail',
      id: 'abc-123',
      mode: 'shop',
    });
    expect(parseLocation('/recipe/abc-123/edit')).toEqual({
      name: 'recipe-edit',
      id: 'abc-123',
    });
    expect(parseLocation('/meals')).toEqual({ name: 'meals' });
    expect(parseLocation('/grocery')).toEqual({ name: 'grocery' });
    expect(parseLocation('/meal/m-1', '?mode=shop&r=abc-123')).toEqual({
      name: 'meal-detail',
      id: 'm-1',
      mode: 'shop',
      recipeId: 'abc-123',
    });
    expect(parseLocation('/sync')).toEqual({ name: 'sync' });
    expect(parseLocation('/sync/')).toEqual({ name: 'sync' });
    expect(parseLocation('/sync/AB12CD34')).toEqual({
      name: 'sync',
      code: 'AB12CD34',
    });
  });

  it('parses optional variant query parameters on recipe detail, edit, and meal detail routes', () => {
    expect(parseLocation('/recipe/abc', '?v=coffee')).toEqual({
      name: 'recipe-detail',
      id: 'abc',
      mode: 'cook',
      variantId: 'coffee',
    });
    expect(parseLocation('/recipe/abc', '?mode=shop&v=coffee')).toEqual({
      name: 'recipe-detail',
      id: 'abc',
      mode: 'shop',
      variantId: 'coffee',
    });
    expect(parseLocation('/recipe/abc/edit', '?v=coffee')).toEqual({
      name: 'recipe-edit',
      id: 'abc',
      variantId: 'coffee',
    });
    expect(parseLocation('/recipe/abc', '?v=')).toEqual({
      name: 'recipe-detail',
      id: 'abc',
      mode: 'cook',
    });
    expect(parseLocation('/meal/m1', '?r=abc::coffee')).toEqual({
      name: 'meal-detail',
      id: 'm1',
      mode: 'cook',
      recipeId: 'abc::coffee',
    });
  });

  it('intercepts push navigations but never intercepts reload navigations', () => {
    const listeners = new Set<EventListener>();
    const fakeNav = {
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (type === 'navigate') listeners.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        if (type === 'navigate') listeners.delete(cb);
      }),
      navigate: vi.fn(),
    };
    vi.stubGlobal('window', {
      location: {
        origin: 'https://mize.example',
        pathname: '/',
        search: '',
      },
      navigation: fakeNav,
    });

    const cleanup = initRouter();

    const reloadIntercept = vi.fn();
    const reloadEvent = {
      canIntercept: true,
      navigationType: 'reload',
      hashChange: false,
      downloadRequest: null,
      formData: null,
      destination: { url: 'https://mize.example/meals' },
      intercept: reloadIntercept,
    } as unknown as Event;

    for (const cb of listeners) cb(reloadEvent);
    expect(reloadIntercept).not.toHaveBeenCalled();

    const pushIntercept = vi.fn((opts?: { handler?: () => void }) => {
      opts?.handler?.();
    });
    const pushEvent = {
      canIntercept: true,
      navigationType: 'push',
      hashChange: false,
      downloadRequest: null,
      formData: null,
      destination: { url: 'https://mize.example/meals' },
      intercept: pushIntercept,
    } as unknown as Event;

    for (const cb of listeners) cb(pushEvent);
    expect(pushIntercept).toHaveBeenCalledOnce();
    expect(router.route).toEqual({ name: 'meals' });

    cleanup();
  });
});
