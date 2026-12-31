/**
 * Screen Wake Lock controller for Cook View (supported in Chrome and iOS Safari 16.4+).
 */

export const wakeLock = $state<{
  supported: boolean;
  active: boolean;
  desired: boolean;
}>({
  supported: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
  active: false,
  desired: false,
});

let sentinel: WakeLockSentinel | null = null;

async function acquire(): Promise<void> {
  if (!wakeLock.supported || !wakeLock.desired) return;
  try {
    sentinel = await navigator.wakeLock.request('screen');
    wakeLock.active = true;
    sentinel.addEventListener('release', () => {
      sentinel = null;
      wakeLock.active = false;
    });
  } catch {
    wakeLock.active = false;
  }
}

export async function setWakeLock(enabled: boolean): Promise<void> {
  wakeLock.desired = enabled;
  if (enabled) {
    await acquire();
  } else if (sentinel) {
    await sentinel.release().catch(() => {});
    sentinel = null;
    wakeLock.active = false;
  }
}

export function attachWakeLockVisibility(): () => void {
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible' && wakeLock.desired && !sentinel) {
      void acquire();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    void setWakeLock(false);
  };
}
