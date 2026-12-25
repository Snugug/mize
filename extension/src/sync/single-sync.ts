/**
 * One-way single-recipe WebRTC P2P sync host compatible with Mize's `/sync/<CODE>` protocol.
 */
import { computeDelta, packArchive } from '$lib/sync/archive';
import { generateCode } from '$lib/sync/code';
import { attend, channel, open, prepare, WAIT } from '$lib/sync/connection';
import {
  DISCONNECTED,
  EXPIRED,
  OUTDATED,
  STALLED,
  UNANSWERED,
  UNPROVEN,
  UNREACHABLE,
  UNROUTABLE,
  UNSTARTED,
} from '$lib/sync/failures';
import { renderQrSvg } from '$lib/sync/qr';
import { check, prove } from '$lib/sync/secret';
import type { Signal } from '$lib/sync/signal';
import { Disconnected, exchange, Outdated, Unverified } from '$lib/sync/transfer';
import type { ImageRecord, RecipeRecord, SyncIndex } from '$lib/types';
import { DEFAULT_MIZE_ORIGIN, normalizeMizeOrigin } from './settings';

const REALM = 'recipes:';
const EXPIRY_MS = 600_000;
const INTERRUPTED = 'Sync interrupted before finishing.';

export type SingleSyncPhase =
  | 'preparing'
  | 'waiting'
  | 'connecting'
  | 'syncing'
  | 'done'
  | 'failed';

export interface SingleSyncState {
  phase: SingleSyncPhase;
  code: string;
  deepLink: string;
  qrSvg: string;
  error: string;
}

export function buildPushIndex(
  recipe: RecipeRecord,
  image?: ImageRecord,
): string {
  const index: SyncIndex = {
    version: 1,
    mode: 'push',
    recipes: { [recipe.id]: recipe.updatedAt },
    meals: {},
    images: image ? [image.hash] : [],
  };
  return JSON.stringify(index);
}

export async function buildSingleRecipeDelta(
  recipe: RecipeRecord,
  image: ImageRecord | undefined,
  peerIndexText: string,
): Promise<string> {
  const localHashes = image ? [image.hash] : [];
  const delta = computeDelta([recipe], [], localHashes, peerIndexText);
  const images =
    image && delta.missingImageHashes.includes(image.hash) ? [image] : [];
  return packArchive({
    recipes: delta.recipes,
    meals: [],
    images,
  });
}

export interface SingleSyncHostOptions {
  recipe: RecipeRecord;
  image?: ImageRecord;
  mizeOrigin?: string;
  onState: (state: SingleSyncState) => void;
}

export interface SingleSyncHostHandle {
  stop: () => void;
}

export function createSingleRecipeSyncHost(
  opts: SingleSyncHostOptions,
): SingleSyncHostHandle {
  const origin =
    (opts.mizeOrigin ? normalizeMizeOrigin(opts.mizeOrigin) : null) ??
    DEFAULT_MIZE_ORIGIN;
  const code = generateCode();
  const deepLink = `${origin}/sync/${code}`;
  const qrSvg = renderQrSvg(deepLink);

  let signal: Signal | undefined;
  let connection: RTCPeerConnection | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let currentPhase: SingleSyncPhase = 'preparing';

  const emit = (phase: SingleSyncPhase, error = ''): void => {
    if (stopped) return;
    currentPhase = phase;
    opts.onState({ phase, code, deepLink, qrSvg, error });
  };

  const cleanup = (): void => {
    clearTimeout(timer);
    timer = undefined;
    signal?.close();
    connection?.close();
    signal = undefined;
    connection = undefined;
  };

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cleanup();
  };

  const fail = (error: string): void => {
    if (stopped) return;
    emit('failed', error);
    stopped = true;
    cleanup();
  };

  const expectPeer = (): void => {
    emit('connecting');
    clearTimeout(timer);
    timer = setTimeout(() => fail(STALLED), WAIT);
  };

  const lost = (): void => {
    if (
      currentPhase === 'preparing' ||
      currentPhase === 'waiting' ||
      currentPhase === 'connecting'
    ) {
      fail(UNREACHABLE);
    }
  };

  const runExchange = (
    pc: RTCPeerConnection,
    opened: Promise<RTCDataChannel>,
    key: CryptoKey,
  ): void => {
    void (async () => {
      try {
        const dc = await opened;
        if (stopped) return;
        signal?.close();
        emit('syncing');

        await exchange({
          channel: dc,
          proof: prove(key, pc),
          check: (p) => check(key, pc, p),
          index: async () => {
            clearTimeout(timer);
            return buildPushIndex(opts.recipe, opts.image);
          },
          archive: async (peerIndex) =>
            buildSingleRecipeDelta(opts.recipe, opts.image, peerIndex),
          absorb: async () => {
            // One-way push host: discard any incoming payload from older Mize peers
          },
        });

        if (stopped) return;
        emit('done');
        stopped = true;
        cleanup();
      } catch (error) {
        if (stopped) return;
        if (error instanceof Unverified) fail(UNPROVEN);
        else if (error instanceof Outdated) fail(OUTDATED);
        else if (error instanceof Disconnected) fail(DISCONNECTED);
        else fail(INTERRUPTED);
      }
    })();
  };

  emit('preparing');
  timer = setTimeout(() => fail(EXPIRED), EXPIRY_MS);

  void (async () => {
    const started = await prepare(code, REALM).catch(() => null);
    if (stopped) return;
    if (!started) {
      fail(UNSTARTED);
      return;
    }

    const { room, key, servers } = started;
    emit('waiting');
    signal = attend(
      room,
      () => {
        if (stopped || connection) return;
        const pc = open(servers, () => fail(UNROUTABLE));
        connection = pc;
        expectPeer();
        runExchange(pc, channel(pc), key);
        return {
          pc,
          end: () => fail(UNANSWERED),
        };
      },
      lost,
    );
  })();

  return { stop };
}
