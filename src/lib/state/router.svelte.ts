/**
 * Reactive router built on the browser Navigation API (`window.navigation`).
 */
import { href, parseLocation, type Route } from './routes';

export { href, parseLocation, type Route };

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
  if (!nav) return () => {};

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
      },
    });
  };

  nav.addEventListener('navigate', onNavigate);
  return () => nav.removeEventListener('navigate', onNavigate);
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
