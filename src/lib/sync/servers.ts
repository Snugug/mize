/**
 * Metered STUN and TURN server credential lookup (reusing the exact Metered project config).
 */

const RELAY =
  'https://magicmonster.metered.live/api/v1/turn/credentials?apiKey=705b1138d594ba222e95f2962f2b93da8e90';

const LOOKUP_TIMEOUT = 10000;

export async function servers(): Promise<RTCIceServer[]> {
  const response = await fetch(RELAY, {
    cache: 'no-store',
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT),
  });
  const list: unknown = response.ok ? await response.json() : null;
  if (!Array.isArray(list)) throw new Error('No relay servers available');
  return list as RTCIceServer[];
}
