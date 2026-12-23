/**
 * Reactive router built on the browser Navigation API (`window.navigation`),
 * with a History API fallback for engines without `window.navigation`.
 */
import { href, parseLocation, type Route } from './routes';

export { href, parseLocation, type Route };

interface NavigateEventLike extends Event {
  readonly canIntercept: boolean;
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

function currentRoute(): Route {
  if (typeof window === 'undefined') return { name: 'library' };
  return parseLocation(window.location.pathname, window.location.search);
}

export const router = $state<{ route: Route }>({
  route: currentRoute(),
});

export function initRouter(): () => void {
  router.route = currentRoute();
  const nav = getNavigation();

  if (nav) {
    const onNavigate = (rawEvent: Event): void => {
      const event = rawEvent as NavigateEventLike;
      if (
        !event.canIntercept ||
        event.hashChange ||
        event.downloadRequest !== null ||
        event.formData !== null
      ) {
        return;
      }
      const dest = new URL(event.destination.url);
      if (dest.origin !== window.location.origin) return;

      event.intercept({
        handler() {
          router.route = parseLocation(dest.pathname, dest.search);
        },
      });
    };

    nav.addEventListener('navigate', onNavigate);
    return () => nav.removeEventListener('navigate', onNavigate);
  }

  const onPopState = (): void => {
    router.route = currentRoute();
  };

  const onClick = (event: MouseEvent): void => {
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
    const anchor = (event.target as Element | null)?.closest('a[href]');
    if (!anchor) return;
    if (
      anchor.hasAttribute('download') ||
      (anchor.getAttribute('target') && anchor.getAttribute('target') !== '_self')
    ) {
      return;
    }
    const rawHref = anchor.getAttribute('href') ?? '';
    if (rawHref.startsWith('#')) return;
    const dest = new URL(rawHref, window.location.href);
    if (dest.origin !== window.location.origin) return;

    event.preventDefault();
    history.pushState({}, '', `${dest.pathname}${dest.search}${dest.hash}`);
    router.route = parseLocation(dest.pathname, dest.search);
  };

  window.addEventListener('popstate', onPopState);
  document.addEventListener('click', onClick);
  return () => {
    window.removeEventListener('popstate', onPopState);
    document.removeEventListener('click', onClick);
  };
}

export function navigate(
  path: string,
  options?: { replace?: boolean },
): void {
  const target = href(path);
  const nav = getNavigation();
  if (nav) {
    nav.navigate(target, { history: options?.replace ? 'replace' : 'auto' });
    return;
  }

  const dest = new URL(target, window.location.origin);
  if (options?.replace) {
    history.replaceState({}, '', `${dest.pathname}${dest.search}`);
  } else {
    history.pushState({}, '', `${dest.pathname}${dest.search}`);
  }
  router.route = parseLocation(dest.pathname, dest.search);
}
