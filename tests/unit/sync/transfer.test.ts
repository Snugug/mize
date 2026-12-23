import { describe, expect, it } from 'vitest';
import { exchange, Unverified } from '$lib/sync/transfer';

class MockDataChannel extends EventTarget {
  binaryType: BinaryType = 'arraybuffer';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  peer!: MockDataChannel;
  closed = false;

  send(data: string | Uint8Array): void {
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

function pairChannels(): [RTCDataChannel, RTCDataChannel] {
  const a = new MockDataChannel();
  const b = new MockDataChannel();
  a.peer = b;
  b.peer = a;
  return [a as unknown as RTCDataChannel, b as unknown as RTCDataChannel];
}

describe('chunked RTCDataChannel exchange', () => {
  it('verifies proofs, trades indexes, streams chunked archives, and closes on mutual ack', async () => {
    const [chA, chB] = pairChannels();
    let absorbedA = '';
    let absorbedB = '';
    const bigPayload = JSON.stringify({ data: 'x'.repeat(40000) });

    await Promise.all([
      exchange({
        channel: chA,
        proof: Promise.resolve('proof-a'),
        check: async (p) => p === 'proof-b',
        index: async () => '{"v":1,"side":"a"}',
        archive: async () => bigPayload,
        absorb: async (text) => {
          absorbedA = text;
        },
      }),
      exchange({
        channel: chB,
        proof: Promise.resolve('proof-b'),
        check: async (p) => p === 'proof-a',
        index: async () => '{"v":1,"side":"b"}',
        archive: async () => '{"from":"b"}',
        absorb: async (text) => {
          absorbedB = text;
        },
      }),
    ]);

    expect(absorbedA).toBe('{"from":"b"}');
    expect(absorbedB).toBe(bigPayload);
  });

  it('rejects with Unverified when peer sends invalid proof', async () => {
    const [chA, chB] = pairChannels();
    const pA = exchange({
      channel: chA,
      proof: Promise.resolve('proof-a'),
      check: async () => false,
      index: async () => '{}',
      archive: async () => '{}',
      absorb: async () => {},
    });
    const pB = exchange({
      channel: chB,
      proof: Promise.resolve('wrong'),
      check: async () => true,
      index: async () => '{}',
      archive: async () => '{}',
      absorb: async () => {},
    }).catch(() => {});

    await expect(pA).rejects.toBeInstanceOf(Unverified);
    chA.close();
    await pB;
  });
});
