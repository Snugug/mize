/**
 * Native app shell integrations:
 * - Deep-link parsing for `https://mize.place`, `https://mize.app`, and `mize://`
 * - Cold-start (`app.getInitialDeepLink`) & warm (`app.deepLink`) routing
 * - Android hardware/gesture back button (`app.backPressed` -> `app.backHandled`)
 * - External link interception (`app.openExternalUrl`)
 */
import {
  getRouterHistoryDepth,
  navigate,
  router,
} from '$lib/state/router.svelte';
import { safeDecodeURIComponent } from '$lib/state/routes';
import { isNativeBridgeAvailable } from './bridge';
import { IS_NATIVE } from './features';
import { nativeRpc, onNativeEvent } from './native-rpc';

const PUBLIC_ORIGIN = (
  import.meta.env.VITE_PUBLIC_ORIGIN || 'https://mize.place'
).replace(/\/+$/, '');

const ACCEPTED_DEEP_LINK_HOSTS = new Set([
  'mize.place',
  'www.mize.place',
  'mize.app',
  'www.mize.app',
]);

const BLOCKED_ANCHOR_SCHEMES = new Set([
  'javascript:',
  'data:',
  'file:',
  'vbscript:',
]);

export type ParsedDeepLink =
  | { kind: 'sync'; code: string }
  | { kind: 'route'; path: string }
  | { kind: 'handoff' };

export function parseNativeDeepLink(rawUrl: string): ParsedDeepLink | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  let segments: string[];
  const search = parsed.search || '';

  if (parsed.protocol === 'mize:') {
    const hostPart = parsed.hostname ? [parsed.hostname] : [];
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    segments = [...hostPart, ...pathParts];
  } else if (
    (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
    ACCEPTED_DEEP_LINK_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    segments = parsed.pathname.split('/').filter(Boolean);
  } else {
    return null;
  }

  const head = segments[0]?.toLowerCase();
  if (!head) return { kind: 'route', path: '/' };

  if (head === 'handoff') {
    return { kind: 'handoff' };
  }
  if (head === 'sync' && segments[1]) {
    const code = safeDecodeURIComponent(segments[1]);
    if (!code) return null;
    return { kind: 'sync', code };
  }
  if (head === 'meals') {
    return { kind: 'route', path: `/meals${search}` };
  }
  if (head === 'grocery') {
    return { kind: 'route', path: `/grocery${search}` };
  }
  if (head === 'recipe') {
    if (segments[1] === 'new') {
      return { kind: 'route', path: '/recipe/new' };
    }
    if (segments[1] && segments[2] === 'edit') {
      const id = safeDecodeURIComponent(segments[1]);
      if (!id) return null;
      return {
        kind: 'route',
        path: `/recipe/${encodeURIComponent(id)}/edit${search}`,
      };
    }
    if (segments[1]) {
      const id = safeDecodeURIComponent(segments[1]);
      if (!id) return null;
      return {
        kind: 'route',
        path: `/recipe/${encodeURIComponent(id)}${search}`,
      };
    }
  }
  if (head === 'meal' && segments[1]) {
    const id = safeDecodeURIComponent(segments[1]);
    if (!id) return null;
    return {
      kind: 'route',
      path: `/meal/${encodeURIComponent(id)}${search}`,
    };
  }
  return null;
}

function closeTopOpenLayer(): boolean {
  if (typeof document === 'undefined') return false;

  const openDialogs = Array.from(
    document.querySelectorAll<HTMLDialogElement>('dialog[open]'),
  );
  if (openDialogs.length > 0) {
    const topDialog = openDialogs[openDialogs.length - 1];
    // Dispatch cancelable CancelEvent first so NavDrawer can run smooth close
    const cancelEv = new Event('cancel', { cancelable: true });
    const notPrevented = topDialog.dispatchEvent(cancelEv);
    if (notPrevented && topDialog.open) {
      topDialog.close();
    }
    return true;
  }

  const openPopovers = Array.from(
    document.querySelectorAll<HTMLElement>('[popover]:popover-open'),
  ).filter((el) => !el.classList.contains('toast-stack'));
  if (openPopovers.length > 0) {
    const topPopover = openPopovers[openPopovers.length - 1];
    topPopover.hidePopover?.();
    return true;
  }

  return false;
}

export function handleNativeBackPress(options?: {
  onCloseSync?: () => boolean;
}): boolean {
  if (closeTopOpenLayer()) return true;
  if (options?.onCloseSync?.()) return true;

  if (getRouterHistoryDepth() > 0 && typeof window !== 'undefined') {
    window.history.back();
    return true;
  }
  if (router.route.name !== 'library') {
    navigate('/');
    return true;
  }
  return false;
}

function resolveExternalTargetUrl(anchor: HTMLAnchorElement): string | null {
  const rawHref = anchor.getAttribute('href');
  if (!rawHref || rawHref.startsWith('#')) return null;

  let dest: URL;
  try {
    dest = new URL(anchor.href || rawHref, window.location.href);
  } catch {
    return null;
  }

  // On native bundles, static /about and /privacy pages are not bundled locally.
  if (
    IS_NATIVE &&
    dest.origin === window.location.origin &&
    /^\/(?:about|privacy)(?:\/|\.html)?$/i.test(dest.pathname)
  ) {
    const clean = dest.pathname.replace(/\.html$/i, '').replace(/\/+$/, '');
    return `${PUBLIC_ORIGIN}${clean}`;
  }

  if (dest.protocol !== 'http:' && dest.protocol !== 'https:') {
    return null;
  }

  const isBlankTarget = anchor.target === '_blank';
  const isDifferentOrigin =
    dest.origin !== window.location.origin &&
    !(
      dest.protocol === window.location.protocol &&
      dest.host === window.location.host
    );

  if (isBlankTarget || isDifferentOrigin) {
    return dest.toString();
  }
  return null;
}

export interface NativeAppLifecycleOptions {
  onSyncCode: (code: string) => void;
  onHandoffTrigger: () => void;
  onCloseSync?: () => boolean;
}

export function initNativeAppLifecycle(
  options: NativeAppLifecycleOptions,
): () => void {
  if (!isNativeBridgeAvailable()) return () => {};

  const applyDeepLink = (url: string | null | undefined): void => {
    if (!url) return;
    const parsed = parseNativeDeepLink(url);
    if (!parsed) return;
    if (parsed.kind === 'sync') {
      options.onSyncCode(parsed.code);
    } else if (parsed.kind === 'handoff') {
      options.onHandoffTrigger();
    } else if (parsed.kind === 'route') {
      navigate(parsed.path);
    }
  };

  void nativeRpc('app.getInitialDeepLink', {})
    .then((res) => applyDeepLink(res?.url))
    .catch(() => {});

  const unsubDeepLink = onNativeEvent('app.deepLink', (payload) => {
    applyDeepLink(payload?.url);
  });

  const unsubBack = onNativeEvent('app.backPressed', (payload) => {
    const handled = handleNativeBackPress({
      onCloseSync: options.onCloseSync,
    });
    void nativeRpc('app.backHandled', {
      token: payload.token,
      handled,
    }).catch(() => {});
  });

  const onDocumentClick = (rawEvent: Event): void => {
    const event = rawEvent as MouseEvent;
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target as Element | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = anchor.getAttribute('href')?.trim();
    if (rawHref) {
      let scheme = '';
      try {
        scheme = new URL(rawHref, window.location.href).protocol.toLowerCase();
      } catch {
        const match = /^([a-z][a-z0-9+.-]*:)/i.exec(rawHref);
        scheme = match ? match[1].toLowerCase() : '';
      }
      if (BLOCKED_ANCHOR_SCHEMES.has(scheme)) {
        event.preventDefault();
        return;
      }
    }
    const externalUrl = resolveExternalTargetUrl(anchor);
    if (!externalUrl) return;
    event.preventDefault();
    void nativeRpc('app.openExternalUrl', { url: externalUrl }).catch(() => {});
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('click', onDocumentClick, { capture: true });
  }

  return () => {
    unsubDeepLink();
    unsubBack();
    if (typeof document !== 'undefined') {
      document.removeEventListener('click', onDocumentClick, { capture: true });
    }
  };
}
