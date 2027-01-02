/**
 * Chunked RTCDataChannel exchange: mutual proof verification, delta index trade,
 * 16 KB chunked archive streaming with backpressure, and mutual ack close.
 */
import { queue } from './queue';

const CHUNK = 16384;
const HIGH = 1048576;
const END = 'end';
const ACK = 'ack';
export const MAX_RECEIVE_BYTES = 100 * 1024 * 1024;

export class Disconnected extends Error {}
export class Unverified extends Error {}
export class Outdated extends Error {}

export interface Exchange {
  channel: RTCDataChannel;
  proof: Promise<string>;
  check: (proof: string) => Promise<boolean>;
  index: () => Promise<string>;
  archive: (peerIndex: string) => Promise<string>;
  absorb: (archive: string) => Promise<void>;
  /** Optional lower cap on received binary bytes (clamped to MAX_RECEIVE_BYTES). */
  maxReceiveBytes?: number;
}

interface Trust {
  open(): void;
  refused(): void;
  message(text: string, streamed: boolean): void | Promise<void>;
  closed(): void;
}

export async function stream(
  channel: RTCDataChannel,
  text: string,
): Promise<void> {
  const bytes = new TextEncoder().encode(text);
  for (let i = 0; i < bytes.length; i += CHUNK) {
    if (channel.bufferedAmount > HIGH) {
      await new Promise<void>((drained) =>
        channel.addEventListener('bufferedamountlow', () => drained(), {
          once: true,
        }),
      );
    }
    channel.send(bytes.subarray(i, i + CHUNK));
  }
  channel.send(END);
}

function toArrayBuffer(data: unknown): ArrayBuffer | null {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    return data.buffer.slice(
      data.byteOffset,
      data.byteOffset + data.byteLength,
    ) as ArrayBuffer;
  }
  return null;
}

function gather(
  channel: RTCDataChannel,
  receive: (text: string, streamed: boolean) => void | Promise<void>,
  canAcceptBinary: () => boolean,
  onPreAuthBinary: () => void,
  cap: () => number,
  closed: () => void,
): void {
  channel.binaryType = 'arraybuffer';
  let chunks: ArrayBuffer[] = [];
  let held = 0;
  const order = queue();
  const refused = new AbortController();

  channel.addEventListener(
    'message',
    (e: MessageEvent) => {
      const binary = toArrayBuffer(e.data);
      if (binary !== null) {
        if (!canAcceptBinary()) {
          chunks = [];
          held = 0;
          refused.abort();
          onPreAuthBinary();
          channel.close();
          return;
        }
        held += binary.byteLength;
        if (held <= cap()) {
          chunks.push(binary);
        } else {
          chunks = [];
          held = 0;
          refused.abort();
          channel.close();
        }
      } else if (e.data === END) {
        if (!canAcceptBinary()) {
          chunks = [];
          held = 0;
          refused.abort();
          onPreAuthBinary();
          channel.close();
          return;
        }
        const textPromise = new Blob(chunks).text();
        chunks = [];
        held = 0;
        order(async () => receive(await textPromise, true));
      } else if (typeof e.data === 'string') {
        const text = e.data;
        order(() => receive(text, false));
      }
    },
    { signal: refused.signal },
  );

  channel.addEventListener('close', () => order(closed));
}

async function vouch(
  channel: RTCDataChannel,
  proof: Promise<string>,
  check: (proof: string) => Promise<boolean>,
  cap: () => number,
  trust: Trust,
): Promise<void> {
  let verified: boolean | undefined;
  gather(
    channel,
    async (text, streamed) => {
      if (verified) return trust.message(text, streamed);
      if (verified === false) return;
      verified = !streamed && (await check(text));
      if (verified) {
        trust.open();
      } else {
        trust.refused();
        channel.close();
      }
    },
    () => verified === true,
    () => {
      if (verified !== false) {
        verified = false;
        trust.refused();
      }
    },
    cap,
    trust.closed,
  );
  channel.send(await proof);
}

export function exchange({
  channel,
  proof,
  check,
  index,
  archive,
  absorb,
  maxReceiveBytes,
}: Exchange): Promise<void> {
  channel.bufferedAmountLowThreshold = CHUNK * 16;
  const receiveCap =
    typeof maxReceiveBytes === 'number' &&
    Number.isFinite(maxReceiveBytes) &&
    maxReceiveBytes > 0
      ? Math.min(maxReceiveBytes, MAX_RECEIVE_BYTES)
      : MAX_RECEIVE_BYTES;

  return new Promise((resolve, reject) => {
    let indexed = false;
    let sent: Promise<void> | undefined;
    let merged = false;
    let acknowledged = false;

    const settle = (): void => {
      if (merged && acknowledged) channel.close();
    };

    const announce = (): Promise<void> =>
      (sent ??= proven.then(index).then((text) => channel.send(text)));

    const message = async (text: string, streamed: boolean): Promise<void> => {
      if (!indexed) {
        indexed = true;
        if (streamed) return reject(new Outdated());
        announce()
          .then(() => archive(text))
          .then((mine) => stream(channel, mine))
          .catch(reject);
      } else if (streamed) {
        try {
          await absorb(text);
          merged = true;
          channel.send(ACK);
          settle();
        } catch (error) {
          reject(error);
        }
      } else if (text === ACK) {
        acknowledged = true;
        settle();
      }
    };

    const proven = vouch(channel, proof, check, () => receiveCap, {
      open: () => announce().catch(reject),
      refused: () => reject(new Unverified()),
      message,
      closed: () =>
        merged && acknowledged ? resolve() : reject(new Disconnected()),
    }).catch(() => Promise.reject(new Unverified()));

    proven.catch(reject);
  });
}
