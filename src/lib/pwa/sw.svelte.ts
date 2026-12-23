/**
 * Native Service Worker registration and update prompt state (no workbox-window wrapper).
 */

export const swState = $state<{
  needRefresh: boolean;
  offlineReady: boolean;
}>({
  needRefresh: false,
  offlineReady: false,
});

let registration: ServiceWorkerRegistration | undefined;

export function initServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (import.meta.env.DEV) return;

  navigator.serviceWorker
    .register('./sw.js', { scope: './' })
    .then((reg) => {
      registration = reg;
      if (reg.waiting) {
        swState.needRefresh = true;
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state !== 'installed') return;
          if (navigator.serviceWorker.controller) {
            swState.needRefresh = true;
          } else {
            swState.offlineReady = true;
          }
        });
      });
    })
    .catch(() => {});

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    window.location.reload();
  });
}

export async function applyUpdate(): Promise<void> {
  swState.needRefresh = false;
  if (registration?.waiting) {
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
  } else {
    window.location.reload();
  }
}
