/**
 * Metered STUN and TURN server credential lookup (reusing the exact Metered project config).
 */

// Configure VITE_METERED_TURN_KEY via CI/env vars and rotate the fallback key for production deployments.
const FALLBACK_TURN_KEY = '705b1138d594ba222e95f2962f2b93da8e90';
const TURN_ENDPOINT = 'https://magicmonster.metered.live/api/v1/turn/credentials';

function resolveRelayUrl(): string {
  const key =
    (import.meta.env.VITE_METERED_TURN_KEY ?? '').trim() || FALLBACK_TURN_KEY;
  return `${TURN_ENDPOINT}?apiKey=${encodeURIComponent(key)}`;
}

const LOOKUP_TIMEOUT = 10000;

export async function servers(): Promise<RTCIceServer[]> {
  const response = await fetch(resolveRelayUrl(), {
    cache: 'no-store',
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT),
  });
  const list: unknown = response.ok ? await response.json() : null;
  if (!Array.isArray(list)) throw new Error('No relay servers available');
  return list as RTCIceServer[];
}
