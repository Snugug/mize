/**
 * Native Service Worker registration and prompt-mode update controller.
 * Checks for updates on boot and whenever the app resumes visibility (important for
 * installed iOS PWAs), surfaces waiting updates via `swState.needRefresh`, and
 * activates them on demand via `SKIP_WAITING`.
 */

export const swState = $state<{
  needRefresh: boolean;
  offlineReady: boolean;
}>({
  needRefresh: false,
  offlineReady: false,
});

let registration: ServiceWorkerRegistration | undefined;
let dismissedWorker: ServiceWorker | null = null;
let reloading = false;

function markWaiting(worker: ServiceWorker | null): void {
  if (!worker || worker === dismissedWorker) return;
  swState.needRefresh = true;
}

export function initServiceWorker(): () => void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  if (import.meta.env.MODE === 'development') return () => {};

  const onControllerChange = (): void => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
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
  dismissedWorker = registration?.waiting ?? null;
  swState.needRefresh = false;
}

export async function applyUpdate(): Promise<void> {
  swState.needRefresh = false;
  if (registration?.waiting) {
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
  } else {
    window.location.reload();
  }
}
