import { describe, expect, it } from 'vitest';
import { check, derive, prove } from '$lib/sync/secret';

function fakePc(localFp: string, remoteFp: string): RTCPeerConnection {
  return {
    localDescription: {
      type: 'offer',
      sdp: `v=0\r\na=fingerprint:sha-256 ${localFp}\r\n`,
    },
    remoteDescription: {
      type: 'answer',
      sdp: `v=0\r\na=fingerprint:sha-256 ${remoteFp}\r\n`,
    },
  } as unknown as RTCPeerConnection;
}

describe('PBKDF2/HKDF room secret and DTLS-bound proof', () => {
  it('derives deterministic isolated room and verifies mutual DTLS proofs', async () => {
    const a = await derive('AB12CD34', 'recipes:');
    const b = await derive('AB12CD34', 'recipes:');
    const other = await derive('AB12CD34', 'other:');

    expect(a.room).toBe(b.room);
    expect(a.room).not.toBe(other.room);
    expect(a.room).toMatch(/^[0-9a-f]{40}$/);

    const hostPc = fakePc('AA:BB:CC', 'DD:EE:FF');
    const guestPc = fakePc('DD:EE:FF', 'AA:BB:CC');

    const hostProof = await prove(a.key, hostPc);
    expect(await check(b.key, guestPc, hostProof)).toBe(true);

    // MITM with different remote fingerprint fails verification
    const mitmPc = fakePc('DD:EE:FF', '11:22:33');
    expect(await check(b.key, mitmPc, hostProof)).toBe(false);
  });
});
