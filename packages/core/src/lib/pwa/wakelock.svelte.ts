/**
 * Screen Wake Lock controller for Cook View.
 * Uses native `wakelock.set` on iOS/Android when `nativeWakeLock` is enabled,
 * and falls back to the Web Screen Wake Lock API on web browsers.
 */
import { isNativeBridgeAvailable } from '$lib/platform/bridge';
import {
  FEATURE_NATIVE_WAKE_LOCK,
  isFeatureEnabled,
} from '$lib/platform/features';
import { nativeRpc } from '$lib/platform/native-rpc';

function useNativeWakeLock(): boolean {
  return (
    FEATURE_NATIVE_WAKE_LOCK &&
    isFeatureEnabled('nativeWakeLock') &&
    isNativeBridgeAvailable()
  );
}

export const wakeLock = $state<{
  supported: boolean;
  active: boolean;
  desired: boolean;
}>({
  supported:
    useNativeWakeLock() ||
    (typeof navigator !== 'undefined' && 'wakeLock' in navigator),
  active: false,
  desired: false,
});

let sentinel: WakeLockSentinel | null = null;

async function acquire(): Promise<void> {
  if (!wakeLock.desired) return;
  if (useNativeWakeLock()) {
    wakeLock.supported = true;
    try {
      const res = await nativeRpc('wakelock.set', { enabled: true });
      wakeLock.active = Boolean(res.active);
    } catch {
      wakeLock.active = false;
    }
    return;
  }
  if (!wakeLock.supported) return;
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
  if (useNativeWakeLock()) {
    wakeLock.supported = true;
    try {
      const res = await nativeRpc('wakelock.set', { enabled });
      wakeLock.active = Boolean(res.active);
    } catch {
      wakeLock.active = false;
    }
    return;
  }
  if (enabled) {
    await acquire();
  } else if (sentinel) {
    await sentinel.release().catch(() => {});
    sentinel = null;
    wakeLock.active = false;
  }
}

export function attachWakeLockVisibility(): () => void {
  if (useNativeWakeLock()) {
    wakeLock.supported = true;
  }
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible' && wakeLock.desired) {
      if (useNativeWakeLock() || !sentinel) {
        void acquire();
      }
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    void setWakeLock(false);
  };
}
