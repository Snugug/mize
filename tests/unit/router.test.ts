import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  initRouter,
  isInstalledPwa,
  LAST_LOCATION_STORAGE_KEY,
  router,
} from '$lib/state/router.svelte';
import {
  isPersistableLocation,
  parseLocation,
  parseSyncDeepLink,
  relativeLocation,
} from '$lib/state/routes';

afterEach(() => {
  vi.unstubAllGlobals();
});

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (idx: number) => [...map.keys()][idx] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

function createFakeRouterEnv(options: {
  pathname?: string;
  search?: string;
  hash?: string;
  standalone?: boolean;
  displayMode?: string;
  storedLocation?: string;
}) {
  const navListeners = new Set<EventListener>();
  const winListeners = new Map<string, Set<EventListener>>();
  const docListeners = new Map<string, Set<EventListener>>();
  const storage = createMemoryStorage(
    options.storedLocation !== undefined
      ? { [LAST_LOCATION_STORAGE_KEY]: options.storedLocation }
      : {},
  );
  const location = {
    origin: 'https://mize.example',
    pathname: options.pathname ?? '/',
    search: options.search ?? '',
    hash: options.hash ?? '',
  };
  const replaceState = vi.fn((_state: unknown, _title: string, url?: string | URL | null) => {
    if (typeof url === 'string') {
      const parsed = new URL(url, location.origin);
      location.pathname = parsed.pathname;
      location.search = parsed.search;
      location.hash = parsed.hash;
    }
  });
  const fakeNav = {
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (type === 'navigate') navListeners.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      if (type === 'navigate') navListeners.delete(cb);
    }),
    navigate: vi.fn(),
  };
  const fakeWindow = {
    location,
    navigation: fakeNav,
    localStorage: storage,
    history: { state: null, replaceState },
    navigator: { standalone: options.standalone ?? false },
    matchMedia: vi.fn((query: string) => ({
      matches: Boolean(options.displayMode && query === options.displayMode),
    })),
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      winListeners.get(type)?.delete(cb);
    }),
  };
  const fakeDocument = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type)!.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      docListeners.get(type)?.delete(cb);
    }),
  };

  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeDocument);

  const dispatchNav = (url: string, navigationType: 'push' | 'replace' | 'traverse' = 'push') => {
    const intercept = vi.fn((opts?: { handler?: () => void }) => {
      const parsed = new URL(url, location.origin);
      location.pathname = parsed.pathname;
      location.search = parsed.search;
      location.hash = parsed.hash;
      opts?.handler?.();
    });
    const event = {
      canIntercept: true,
      navigationType,
      hashChange: false,
      downloadRequest: null,
      formData: null,
      destination: { url },
      intercept,
    } as unknown as Event;
    for (const cb of navListeners) cb(event);
    return intercept;
  };

  return {
    location,
    storage,
    replaceState,
    fakeNav,
    navListeners,
    winListeners,
    docListeners,
    fakeDocument,
    dispatchNav,
  };
}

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
    expect(parseLocation('/sync')).toEqual({ name: 'library' });
    expect(parseLocation('/sync/')).toEqual({ name: 'library' });
    expect(parseLocation('/sync/AB12CD34')).toEqual({ name: 'library' });
    expect(parseSyncDeepLink('/sync')).toBeUndefined();
    expect(parseSyncDeepLink('/sync/')).toBeUndefined();
    expect(parseSyncDeepLink('/sync/AB12CD34')).toBe('AB12CD34');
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

  it('identifies persistable app locations and excludes static and sync routes', () => {
    expect(relativeLocation('/meal/m1', '?mode=plan')).toBe('/meal/m1?mode=plan');
    expect(isPersistableLocation('/')).toBe(true);
    expect(isPersistableLocation('/grocery')).toBe(true);
    expect(isPersistableLocation('/recipe/abc?mode=shop&v=mint')).toBe(true);
    expect(isPersistableLocation('/sync')).toBe(false);
    expect(isPersistableLocation('/sync/AB12CD34')).toBe(false);
    expect(isPersistableLocation('/about')).toBe(false);
    expect(isPersistableLocation('/privacy.html')).toBe(false);
    expect(isPersistableLocation('//evil.example/grocery')).toBe(false);
  });

  it('intercepts push navigations but never intercepts reload navigations', () => {
    const { navListeners } = createFakeRouterEnv({ pathname: '/' });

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

    for (const cb of navListeners) cb(reloadEvent);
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

    for (const cb of navListeners) cb(pushEvent);
    expect(pushIntercept).toHaveBeenCalledOnce();
    expect(router.route).toEqual({ name: 'meals' });

    cleanup();
  });

  it('restores last-known location when installed PWA cold-starts at root (iOS standalone & display-mode)', () => {
    const iosEnv = createFakeRouterEnv({
      pathname: '/',
      standalone: true,
      storedLocation: '/meal/m-1?mode=shop&r=abc',
    });
    expect(isInstalledPwa()).toBe(true);

    const cleanupIos = initRouter();
    expect(iosEnv.replaceState).toHaveBeenCalledWith(
      null,
      '',
      '/meal/m-1?mode=shop&r=abc',
    );
    expect(router.route).toEqual({
      name: 'meal-detail',
      id: 'm-1',
      mode: 'shop',
      recipeId: 'abc',
    });
    cleanupIos();

    const desktopPwaEnv = createFakeRouterEnv({
      pathname: '/',
      displayMode: '(display-mode: standalone)',
      storedLocation: '/grocery',
    });
    expect(isInstalledPwa()).toBe(true);

    const cleanupDesktop = initRouter();
    expect(desktopPwaEnv.replaceState).toHaveBeenCalledWith(
      null,
      '',
      '/grocery',
    );
    expect(router.route).toEqual({ name: 'grocery' });
    cleanupDesktop();
  });

  it('persists navigation updates (including returning to /), preserves deep links, skips /sync, and saves on pagehide/visibilitychange', () => {
    const env = createFakeRouterEnv({
      pathname: '/recipe/r-9',
      search: '?mode=shop',
      displayMode: '(display-mode: standalone)',
      storedLocation: '/grocery',
    });

    const cleanup = initRouter();
    // Deep link wins over previously saved /grocery and becomes the new saved location
    expect(env.replaceState).not.toHaveBeenCalled();
    expect(router.route).toEqual({
      name: 'recipe-detail',
      id: 'r-9',
      mode: 'shop',
    });
    expect(env.storage.getItem(LAST_LOCATION_STORAGE_KEY)).toBe(
      '/recipe/r-9?mode=shop',
    );

    // Navigating to /sync does not overwrite saved location
    env.dispatchNav('https://mize.example/sync/AB12CD34');
    expect(env.storage.getItem(LAST_LOCATION_STORAGE_KEY)).toBe(
      '/recipe/r-9?mode=shop',
    );

    // Navigating intentionally to / updates saved location to /
    env.dispatchNav('https://mize.example/');
    expect(env.storage.getItem(LAST_LOCATION_STORAGE_KEY)).toBe('/');

    // Visibility hidden / pagehide flushes latest non-sync location
    env.location.pathname = '/meals';
    env.location.search = '';
    env.fakeDocument.visibilityState = 'hidden';
    for (const cb of env.docListeners.get('visibilitychange') ?? []) {
      cb(new Event('visibilitychange'));
    }
    expect(env.storage.getItem(LAST_LOCATION_STORAGE_KEY)).toBe('/meals');

    env.location.pathname = '/grocery';
    for (const cb of env.winListeners.get('pagehide') ?? []) {
      cb(new Event('pagehide'));
    }
    expect(env.storage.getItem(LAST_LOCATION_STORAGE_KEY)).toBe('/grocery');

    cleanup();
  });

  it('does not restore or overwrite last-known location in regular browser tabs', () => {
    const env = createFakeRouterEnv({
      pathname: '/',
      standalone: false,
      storedLocation: '/grocery',
    });
    expect(isInstalledPwa()).toBe(false);

    const cleanup = initRouter();
    expect(env.replaceState).not.toHaveBeenCalled();
    expect(router.route).toEqual({ name: 'library' });

    env.dispatchNav('https://mize.example/meals');
    expect(router.route).toEqual({ name: 'meals' });
    expect(env.storage.getItem(LAST_LOCATION_STORAGE_KEY)).toBe('/grocery');

    cleanup();
  });
});
