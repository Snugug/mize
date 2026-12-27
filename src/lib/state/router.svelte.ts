/**
 * Reactive router built on the browser Navigation API (`window.navigation`),
 * with last-known route persistence and restoration when running as an
 * installed PWA (e.g. iOS Home Screen / standalone desktop & Android apps).
 */
import {
  href,
  isPersistableLocation,
  parseLocation,
  parseSyncDeepLink,
  relativeLocation,
  type Route,
} from './routes';

export { href, parseLocation, parseSyncDeepLink, type Route };

export const LAST_LOCATION_STORAGE_KEY = 'mize:last-location';

const INSTALLED_DISPLAY_MODES = [
  '(display-mode: standalone)',
  '(display-mode: minimal-ui)',
  '(display-mode: window-controls-overlay)',
  '(display-mode: fullscreen)',
] as const;

interface NavigateEventLike extends Event {
  readonly canIntercept: boolean;
  readonly navigationType?: 'push' | 'replace' | 'reload' | 'traverse';
  readonly hashChange: boolean;
  readonly downloadRequest: string | null;
  readonly formData: FormData | null;
  readonly destination: { readonly url: string };
  intercept(options?: { handler?: () => void | Promise<void> }): void;
}

interface NavigationLike extends EventTarget {
  navigate(
    url: string,
    options?: { history?: 'auto' | 'push' | 'replace' },
  ): unknown;
}

function getNavigation(): NavigationLike | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { navigation?: NavigationLike }).navigation;
}

function getStorage(): Storage | undefined {
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.localStorage?.getItem === 'function'
    ) {
      return window.localStorage;
    }
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      typeof globalThis.localStorage?.getItem === 'function'
    ) {
      return globalThis.localStorage;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Returns true when running inside an installed PWA window on iOS, Android,
 * or desktop rather than a regular browser tab.
 */
export function isInstalledPwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as
    | (Navigator & { standalone?: boolean })
    | undefined;
  if (nav?.standalone === true) return true;
  if (typeof window.matchMedia === 'function') {
    for (const query of INSTALLED_DISPLAY_MODES) {
      try {
        if (window.matchMedia(query)?.matches) return true;
      } catch {
        // Ignore unsupported media query environments
      }
    }
  }
  return false;
}

function persistInstalledLocation(pathname: string, search = ''): void {
  if (!isInstalledPwa()) return;
  const rel = relativeLocation(pathname, search);
  if (!isPersistableLocation(rel)) return;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(LAST_LOCATION_STORAGE_KEY, rel);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function readSavedInstalledLocation(): string | null {
  if (!isInstalledPwa()) return null;
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(LAST_LOCATION_STORAGE_KEY);
    if (!raw || !isPersistableLocation(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

function currentRoute(): Route {
  if (typeof window === 'undefined') return { name: 'library' };
  return parseLocation(window.location.pathname, window.location.search);
}

function currentSyncCode(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return parseSyncDeepLink(window.location.pathname);
}

function resolveInitialState(): { route: Route; syncCode?: string } {
  if (typeof window === 'undefined') return { route: { name: 'library' } };
  const currentRel = relativeLocation(
    window.location.pathname,
    window.location.search,
  );
  const isBareRoot = currentRel === '/' && !window.location.hash;

  if (isInstalledPwa()) {
    if (isBareRoot) {
      const saved = readSavedInstalledLocation();
      if (saved && saved !== '/') {
        try {
          const dest = new URL(saved, window.location.origin);
          if (dest.origin === window.location.origin) {
            const target = href(saved);
            window.history?.replaceState?.(window.history.state, '', target);
            return {
              route: parseLocation(dest.pathname, dest.search),
              syncCode: parseSyncDeepLink(dest.pathname),
            };
          }
        } catch {
          // Fall through to current location if saved value is malformed
        }
      }
    } else {
      persistInstalledLocation(window.location.pathname, window.location.search);
    }
  }

  return {
    route: parseLocation(window.location.pathname, window.location.search),
    syncCode: parseSyncDeepLink(window.location.pathname),
  };
}

export const router = $state<{ route: Route; syncCode?: string }>({
  route: currentRoute(),
  syncCode: currentSyncCode(),
});

export function initRouter(): () => void {
  const initial = resolveInitialState();
  router.route = initial.route;
  router.syncCode = initial.syncCode;
  const cleanups: Array<() => void> = [];

  const nav = getNavigation();
  if (nav) {
    const onNavigate = (rawEvent: Event): void => {
      const event = rawEvent as NavigateEventLike;
      if (
        !event.canIntercept ||
        event.navigationType === 'reload' ||
        event.hashChange ||
        event.downloadRequest !== null ||
        event.formData !== null
      ) {
        return;
      }
      const dest = new URL(event.destination.url);
      if (dest.origin !== window.location.origin) return;
      if (/^\/(?:about|privacy)(?:\/|\.html)?$/i.test(dest.pathname)) return;

      event.intercept({
        handler() {
          router.route = parseLocation(dest.pathname, dest.search);
          router.syncCode = parseSyncDeepLink(dest.pathname);
          persistInstalledLocation(dest.pathname, dest.search);
        },
      });
    };

    nav.addEventListener('navigate', onNavigate);
    cleanups.push(() => nav.removeEventListener('navigate', onNavigate));
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onPageHide = (): void => {
      persistInstalledLocation(window.location.pathname, window.location.search);
    };
    const onPageShow = (event: Event): void => {
      if ((event as PageTransitionEvent).persisted) {
        router.route = currentRoute();
        router.syncCode = currentSyncCode();
      }
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    cleanups.push(() => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    });
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden' && typeof window !== 'undefined') {
        persistInstalledLocation(window.location.pathname, window.location.search);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    cleanups.push(() => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    });
  }

  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

export function navigate(
  path: string,
  options?: { replace?: boolean },
): void {
  const target = href(path);
  getNavigation()?.navigate(target, {
    history: options?.replace ? 'replace' : 'auto',
  });
}
