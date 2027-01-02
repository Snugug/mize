import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isValidSyncCode } from '$lib/sync/code';
import { SILENT } from '$lib/sync/failures';
import { connect, stop, syncState } from '$lib/sync/session.svelte';
import {
  Disconnected,
  exchange,
  MAX_RECEIVE_BYTES,
  Unverified,
} from '$lib/sync/transfer';

class MockDataChannel extends EventTarget {
  binaryType: BinaryType = 'arraybuffer';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  peer!: MockDataChannel;
  closed = false;

  send(data: string | Uint8Array | ArrayBuffer): void {
    const payload =
      data instanceof Uint8Array
        ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
        : data;
    queueMicrotask(() => {
      if (!this.peer.closed) {
        this.peer.dispatchEvent(new MessageEvent('message', { data: payload }));
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    queueMicrotask(() => {
      this.dispatchEvent(new Event('close'));
      if (!this.peer.closed) {
        this.peer.closed = true;
        this.peer.dispatchEvent(new Event('close'));
      }
    });
  }
}

function pairChannels(): [MockDataChannel, MockDataChannel] {
  const a = new MockDataChannel();
  const b = new MockDataChannel();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

afterEach(() => {
  stop();
});

describe('P2P sync code length & zero-click auto-connect prevention', () => {
  it('requires exact 8-character Crockford Base32 sync codes', async () => {
    expect(isValidSyncCode('ABCD-EFGH')).toBe(true);
    expect(isValidSyncCode('AB12CD34')).toBe(true);
    expect(isValidSyncCode('ABCD')).toBe(false);
    expect(isValidSyncCode('ABC1234')).toBe(false);
    expect(isValidSyncCode('ABC123456')).toBe(false);
    expect(isValidSyncCode('ABCD-EFGU')).toBe(false); // U excluded from Crockford Base32

    await connect('ABCD');
    expect(syncState.phase).toBe('failed');
    expect(syncState.error).toBe(SILENT);

    await connect('ABC1234');
    expect(syncState.phase).toBe('failed');
    expect(syncState.error).toBe(SILENT);
  });

  it('SyncDevicePane never auto-calls connect() on deep links or QR scans and requires explicit Connect & Sync click', () => {
    const src = fs.readFileSync(
      path.resolve('packages/core/src/components/sync/SyncDevicePane.svelte'),
      'utf8',
    );
    // connect() must only be called inside handleConnect (explicit form submit)
    const connectCalls = [...src.matchAll(/\bconnect\s*\(/g)];
    expect(connectCalls).toHaveLength(1);
    expect(src).toContain('Connect &amp; Sync');
    expect(src).toContain('Only connect with a device you trust');
  });
});

describe('P2P transfer pre-auth binary rejection and finite receive byte cap', () => {
  it('immediately rejects with Unverified and closes channel when binary ArrayBuffer arrives before proof verification', async () => {
    const [chA, chB] = pairChannels();
    let checkCalled = false;

    const pA = exchange({
      channel: chA as unknown as RTCDataChannel,
      proof: Promise.resolve('proof-a'),
      check: async () => {
        checkCalled = true;
        return true;
      },
      index: async () => '{}',
      archive: async () => '{}',
      absorb: async () => {},
    });

    // Attacker streams binary frame immediately without authenticating
    chB.send(new Uint8Array(1024).buffer);

    await expect(pA).rejects.toBeInstanceOf(Unverified);
    expect(chA.closed).toBe(true);
    expect(checkCalled).toBe(false);
  });

  it('enforces finite receive cap and closes channel on oversized binary streams', async () => {
    expect(Number.isFinite(MAX_RECEIVE_BYTES)).toBe(true);
    expect(MAX_RECEIVE_BYTES).toBe(100 * 1024 * 1024);

    const [chA, chB] = pairChannels();
    const pA = exchange({
      channel: chA as unknown as RTCDataChannel,
      proof: Promise.resolve('proof-a'),
      check: async (p) => p === 'proof-b',
      index: async () => '{"v":1}',
      archive: async () => '{}',
      absorb: async () => {},
      maxReceiveBytes: 1024,
    });

    const pB = exchange({
      channel: chB as unknown as RTCDataChannel,
      proof: Promise.resolve('proof-b'),
      check: async (p) => p === 'proof-a',
      index: async () => '{"v":1}',
      archive: async () => JSON.stringify({ huge: 'A'.repeat(4096) }),
      absorb: async () => {},
    }).catch(() => {});

    await expect(pA).rejects.toBeInstanceOf(Disconnected);
    expect(chA.closed).toBe(true);
    await pB;
  });
});

describe('Deployment security headers, extension MV3 CSP, and Metered env var externalization', () => {
  it('configures strict security headers in firebase.json alongside COOP', () => {
    const firebase = JSON.parse(
      fs.readFileSync(path.resolve('firebase.json'), 'utf8'),
    ) as {
      hosting: {
        headers: Array<{
          source: string;
          headers: Array<{ key: string; value: string }>;
        }>;
      };
    };

    const catchAll = firebase.hosting.headers.find((h) => h.source === '**');
    expect(catchAll).toBeDefined();
    const byKey = new Map(
      (catchAll?.headers ?? []).map((h) => [h.key, h.value]),
    );

    expect(byKey.get('Cross-Origin-Opener-Policy')).toBe(
      'same-origin-allow-popups',
    );
    expect(byKey.get('X-Frame-Options')).toBe('DENY');
    expect(byKey.get('X-Content-Type-Options')).toBe('nosniff');
    expect(byKey.get('Referrer-Policy')).toBe('no-referrer');
    expect(byKey.get('Strict-Transport-Security')).toContain('max-age=31536000');
    expect(byKey.get('Permissions-Policy')).toContain('geolocation=()');

    const csp = byKey.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain('https://accounts.google.com/gsi/client');
    expect(csp).toContain('https://generativelanguage.googleapis.com');
  });

  it('declares explicit MV3 content_security_policy.extension_pages in apps/extension/manifest.json', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve('apps/extension/manifest.json'), 'utf8'),
    ) as {
      content_security_policy?: { extension_pages?: string };
    };
    const csp = manifest.content_security_policy?.extension_pages ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('reads Metered keys from VITE_METERED_* env vars in signal.ts and servers.ts', () => {
    const signalSrc = fs.readFileSync(
      path.resolve('packages/core/src/lib/sync/signal.ts'),
      'utf8',
    );
    const serversSrc = fs.readFileSync(
      path.resolve('packages/core/src/lib/sync/servers.ts'),
      'utf8',
    );
    expect(signalSrc).toContain('import.meta.env.VITE_METERED_SIGNAL_KEY');
    expect(serversSrc).toContain('import.meta.env.VITE_METERED_TURN_KEY');
  });
});
