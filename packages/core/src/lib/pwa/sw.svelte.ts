/**
 * Native Service Worker registration and prompt-mode update controller.
 * Checks for updates on boot and whenever the app resumes visibility (important for
 * installed iOS PWAs), surfaces waiting updates via `swState.needRefresh`, and
 * activates them on demand via `SKIP_WAITING`.
 */

import { FEATURE_SERVICE_WORKER, isFeatureEnabled } from '$lib/platform/features';

export const swState = $state<{
  needRefresh: boolean;
  offlineReady: boolean;
}>({
  needRefresh: false,
  offlineReady: false,
});

let registration: ServiceWorkerRegistration | undefined;
let waitingWorker: ServiceWorker | null = null;
let dismissedWorker: ServiceWorker | null = null;
let reloading = false;
let updateRequested = false;

function triggerReload(): void {
  if (reloading) return;
  reloading = true;
  window.location.reload();
}

function markWaiting(worker: ServiceWorker | null): void {
  if (!worker || worker === dismissedWorker) return;
  waitingWorker = worker;
  swState.needRefresh = true;
}

export function initServiceWorker(): () => void {
  if (!FEATURE_SERVICE_WORKER || !isFeatureEnabled('serviceWorker')) {
    return () => {};
  }
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  if (import.meta.env.MODE === 'development') return () => {};

  reloading = false;
  updateRequested = false;
  let hadController = Boolean(navigator.serviceWorker.controller);

  const onControllerChange = (): void => {
    if (hadController || updateRequested) {
      triggerReload();
    } else {
      hadController = true;
    }
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') {
      void registration?.update().catch(() => {});
    }
  };

  navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
  document.addEventListener('visibilitychange', onVisibilityChange);

  navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then((reg) => {
      registration = reg;
      if (reg.waiting) {
        markWaiting(reg.waiting);
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state !== 'installed') return;
          if (navigator.serviceWorker.controller) {
            markWaiting(reg.waiting ?? installing);
          } else {
            swState.offlineReady = true;
          }
        });
      });
    })
    .catch(() => {});

  return () => {
    navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

export function dismissUpdate(): void {
  dismissedWorker = registration?.waiting ?? waitingWorker;
  swState.needRefresh = false;
}

export async function applyUpdate(): Promise<void> {
  swState.needRefresh = false;
  updateRequested = true;
  const target = registration?.waiting ?? waitingWorker;
  if (!target || target.state === 'activated' || target.state === 'redundant') {
    triggerReload();
    return;
  }

  if (typeof target.addEventListener === 'function') {
    const onStateChange = (): void => {
      if (target.state === 'activated' || target.state === 'redundant') {
        target.removeEventListener?.('statechange', onStateChange);
        triggerReload();
      }
    };
    target.addEventListener('statechange', onStateChange);
  }

  try {
    target.postMessage({ type: 'SKIP_WAITING' });
  } catch {
    triggerReload();
  }
}
