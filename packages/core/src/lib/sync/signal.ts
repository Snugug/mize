/**
 * Signaling over Metered's realtime service (exact project key, isolated via recipes room hashes).
 */
import { SignallingClient, type DirectMessageEvent } from '@metered-ca/realtime';

// Configure VITE_METERED_SIGNAL_KEY via CI/env vars and rotate the fallback key for production deployments.
const FALLBACK_SIGNAL_KEY = 'pk_live_1ff7035630e4a4b14b0d2a37a859b7efb8bffca6';
const KEY =
  (import.meta.env.VITE_METERED_SIGNAL_KEY ?? '').trim() || FALLBACK_SIGNAL_KEY;

export interface Note {
  here?: true;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface Heard {
  note(from: string, note: Note): void;
  joined?(peer: string): void;
  lost(): void;
}

export interface Signal {
  send(to: string, note: Note): void;
  close(): void;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNote(frame: unknown): frame is Note {
  if (!isObject(frame)) return false;
  const { here, description, candidate } = frame;
  return (
    (here === undefined || here === true) &&
    (description === undefined ||
      (isObject(description) &&
        typeof description.sdp === 'string' &&
        (description.type === 'offer' || description.type === 'answer'))) &&
    (candidate === undefined ||
      (isObject(candidate) && typeof candidate.candidate === 'string'))
  );
}

function readNote(data: DirectMessageEvent['data']): Note | null {
  if (typeof data !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(data);
    return isNote(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function join(room: string, heard: Heard, lasting?: boolean): Signal {
  const client = new SignallingClient({
    apiKey: KEY,
    reconnect: lasting ? {} : false,
  });
  let over = false;

  const lose = (): void => {
    if (over) return;
    over = true;
    heard.lost();
  };

  client.on('state-change', ({ to }) => {
    if (to === 'closed') lose();
  });
  client.on('presence', ({ joined }) => {
    joined.forEach(({ peerId }) => heard.joined?.(peerId));
  });
  client.on('direct', ({ from, data }) => {
    const note = readNote(data);
    if (note) heard.note(from, note);
  });

  client
    .connect()
    .then(() => client.subscribe(room))
    .catch(lose);

  return {
    send: (to, note) => {
      client.send(to, JSON.stringify(note)).catch(() => {});
    },
    close: () => {
      over = true;
      client.close();
    },
  };
}
