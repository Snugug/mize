/**
 * Reactive router built on the browser Navigation API (`window.navigation`)
 * with complete `history.pushState` / `popstate` + link-click fallback when
 * `window.navigation` is absent (essential for iOS `WKWebView`), plus
 * last-known route persistence for installed PWAs.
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

let inAppHistoryDepth = 0;

export function getRouterHistoryDepth(): number {
  return inAppHistoryDepth;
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

function syncFromLocation(pathname: string, search = ''): void {
  router.route = parseLocation(pathname, search);
  router.syncCode = parseSyncDeepLink(pathname);
  persistInstalledLocation(pathname, search);
}

function isStaticExcludedPath(pathname: string): boolean {
  const rel = relativeLocation(pathname).split(/[?#]/, 1)[0] || '/';
  return /^\/(?:about|privacy)(?:\/|\.html)?$/i.test(rel);
}

function sameOriginUrl(candidate: URL): boolean {
  if (typeof window === 'undefined') return false;
  if (candidate.origin !== 'null' && window.location.origin !== 'null') {
    return candidate.origin === window.location.origin;
  }
  return (
    candidate.protocol === window.location.protocol &&
    candidate.host === window.location.host
  );
}

export const router = $state<{ route: Route; syncCode?: string }>({
  route: currentRoute(),
  syncCode: currentSyncCode(),
});

export function initRouter(): () => void {
  inAppHistoryDepth = 0;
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
      if (!sameOriginUrl(dest)) return;
      if (isStaticExcludedPath(dest.pathname)) return;

      event.intercept({
        handler() {
          if (event.navigationType === 'push') {
            inAppHistoryDepth += 1;
          } else if (event.navigationType === 'traverse') {
            inAppHistoryDepth = Math.max(0, inAppHistoryDepth - 1);
          }
          syncFromLocation(dest.pathname, dest.search);
        },
      });
    };

    nav.addEventListener('navigate', onNavigate);
    cleanups.push(() => nav.removeEventListener('navigate', onNavigate));
  } else {
    // Full History API fallback for WKWebView / Safari without window.navigation
    if (
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function'
    ) {
      const onPopState = (): void => {
        inAppHistoryDepth = Math.max(0, inAppHistoryDepth - 1);
        syncFromLocation(window.location.pathname, window.location.search);
      };
      window.addEventListener('popstate', onPopState);
      cleanups.push(() => window.removeEventListener('popstate', onPopState));
    }

    if (
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function'
    ) {
      const onDocumentClick = (rawEvent: Event): void => {
        const event = rawEvent as MouseEvent;
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        const target = event.target as Element | null;
        const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
        if (!anchor) return;
        if (
          anchor.hasAttribute('download') ||
          (anchor.target && anchor.target !== '_self')
        ) {
          return;
        }
        const rawHref = anchor.getAttribute('href');
        if (!rawHref || rawHref.startsWith('#')) return;
        let dest: URL;
        try {
          dest = new URL(anchor.href || rawHref, window.location.href);
        } catch {
          return;
        }
        if (!sameOriginUrl(dest)) return;
        if (isStaticExcludedPath(dest.pathname)) return;
        if (
          dest.pathname === window.location.pathname &&
          dest.search === window.location.search &&
          dest.hash !== window.location.hash
        ) {
          return;
        }
        event.preventDefault();
        navigate(relativeLocation(dest.pathname, dest.search));
      };
      document.addEventListener('click', onDocumentClick);
      cleanups.push(() =>
        document.removeEventListener('click', onDocumentClick),
      );
    }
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
  if (typeof window === 'undefined') return;

  const baseHref =
    window.location?.href && URL.canParse(window.location.href)
      ? window.location.href
      : window.location?.origin && window.location.origin !== 'null'
        ? `${window.location.origin}/`
        : 'https://mize.place/';
  let dest: URL;
  try {
    dest = new URL(target, baseHref);
  } catch {
    return;
  }
  if (window.location?.origin && !sameOriginUrl(dest)) {
    return;
  }

  const nav = getNavigation();
  if (nav) {
    nav.navigate(target, {
      history: options?.replace ? 'replace' : 'auto',
    });
    return;
  }

  try {
    if (options?.replace) {
      window.history?.replaceState?.(null, '', target);
    } else {
      window.history?.pushState?.(null, '', target);
      inAppHistoryDepth += 1;
    }
  } catch {
    // Custom-scheme or opaque-origin WebViews may reject history mutation;
    // still sync in-memory route state below.
  }
  syncFromLocation(dest.pathname, dest.search);
}
