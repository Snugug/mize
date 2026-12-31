/**
 * Reactive native capabilities store loaded on boot via `app.getCapabilities()`.
 * Combines compile-time `FEATURES[flag]` with optional runtime `flagOverrides`
 * (which may only disable compile-time-enabled flags).
 */
import { isNativeBridgeAvailable, type NativeCapabilities } from './bridge';
import {
  FEATURES,
  setRuntimeFlagOverrides,
  type MizeFeatures,
} from './features';
import { nativeRpc } from './native-rpc';

export const nativeCapabilities = $state<{
  loaded: boolean;
  available: boolean;
  capabilities: NativeCapabilities | null;
}>({
  loaded: false,
  available: false,
  capabilities: null,
});

let loadInFlight: Promise<NativeCapabilities | null> | null = null;

export function applyNativeCapabilities(
  caps: NativeCapabilities | null,
): void {
  nativeCapabilities.capabilities = caps;
  nativeCapabilities.available = caps !== null;
  nativeCapabilities.loaded = true;
  setRuntimeFlagOverrides(caps?.flagOverrides ?? null);
}

/**
 * Loads `app.getCapabilities()` once on native boot and synchronizes optional
 * runtime `flagOverrides` into the feature flag evaluator.
 */
export function loadNativeCapabilities(): Promise<NativeCapabilities | null> {
  if (!isNativeBridgeAvailable()) {
    applyNativeCapabilities(null);
    return Promise.resolve(null);
  }
  if (nativeCapabilities.loaded) {
    return Promise.resolve(nativeCapabilities.capabilities);
  }
  if (loadInFlight) return loadInFlight;

  loadInFlight = nativeRpc('app.getCapabilities', {})
    .then((caps) => {
      applyNativeCapabilities(caps);
      return caps;
    })
    .catch(() => {
      applyNativeCapabilities(null);
      return null;
    })
    .finally(() => {
      loadInFlight = null;
    });

  return loadInFlight;
}

/**
 * Reactive feature flag check combining compile-time `FEATURES[flag]` with
 * optional runtime `flagOverrides` from `app.getCapabilities()`.
 * Runtime overrides may only disable enabled flags, never re-enable `false` flags.
 */
export function isFeatureEnabled<K extends keyof MizeFeatures>(
  flag: K,
): boolean {
  if (!FEATURES[flag]) return false;
  return nativeCapabilities.capabilities?.flagOverrides?.[flag] !== false;
}

/**
 * Convenience check for a native bridge feature: compile-time enabled,
 * not disabled by runtime `flagOverrides`, and native bridge present.
 */
export function isNativeFeatureActive<K extends keyof MizeFeatures>(
  flag: K,
): boolean {
  return isFeatureEnabled(flag) && isNativeBridgeAvailable();
}

/** Test-only reset for native capabilities state. */
export function _resetNativeCapabilitiesForTests(): void {
  loadInFlight = null;
  nativeCapabilities.loaded = false;
  nativeCapabilities.available = false;
  nativeCapabilities.capabilities = null;
  setRuntimeFlagOverrides(null);
}
