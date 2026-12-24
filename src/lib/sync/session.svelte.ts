/**
 * Reactive Svelte 5 P2P sync session and `.recipebook` export/import actions.
 */
import { database } from '$lib/db/client';
import type { MergeSummary } from '$lib/types';
import {
  buildIndex,
  computeDelta,
  packArchive,
  readArchive,
} from './archive';
import { generateCode, normalizeCode } from './code';
import { WAIT, attend, channel, offer, open, prepare } from './connection';
import {
  DISCONNECTED,
  EXPIRED,
  OUTDATED,
  SILENT,
  STALLED,
  UNANSWERED,
  UNPROVEN,
  UNREACHABLE,
  UNROUTABLE,
  UNSAVED,
  UNSTARTED,
} from './failures';
import { check, prove } from './secret';
import type { Signal } from './signal';
import { Disconnected, Outdated, Unverified, exchange } from './transfer';

const REALM = 'recipes:';
const EXPIRY = 600000;

export type SyncPhase =
  | 'waiting'
  | 'finding'
  | 'connecting'
  | 'syncing'
  | 'done'
  | 'failed';

export const syncState = $state<{
  phase: SyncPhase;
  code: string;
  error: string;
  summary: MergeSummary | null;
}>({
  phase: 'waiting',
  code: '',
  error: '',
  summary: null,
});

let signal: Signal | undefined;
let connection: RTCPeerConnection | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

export function stop(): void {
  generation += 1;
  clearTimeout(timer);
  signal?.close();
  connection?.close();
  signal = undefined;
  connection = undefined;
}

function fail(error: string): void {
  stop();
  syncState.phase = 'failed';
  syncState.error = error;
}

function expect(): void {
  syncState.phase = 'connecting';
  clearTimeout(timer);
  timer = setTimeout(() => fail(STALLED), WAIT);
}

function lost(): void {
  if (['waiting', 'finding', 'connecting'].includes(syncState.phase)) {
    fail(UNREACHABLE);
  }
}

function run(
  pc: RTCPeerConnection,
  opened: Promise<RTCDataChannel>,
  key: CryptoKey,
  onSynced?: () => void,
): void {
  const session = generation;

  opened.then(async (dc) => {
    signal?.close();
    syncState.phase = 'syncing';
    try {
      const [recipes, meals, imageHashes, grocery] = await Promise.all([
        database.allRecipes(true),
        database.allMeals(true),
        database.allImageHashes(),
        database.getGroceryList(),
      ]);

      let mergedSummary: MergeSummary = {
        recipesMerged: 0,
        mealsMerged: 0,
        imagesMerged: 0,
        groceryMerged: false,
      };

      await exchange({
        channel: dc,
        proof: prove(key, pc),
        check: (p) => check(key, pc, p),
        index: async () => {
          clearTimeout(timer);
          return buildIndex(recipes, meals, imageHashes, grocery);
        },
        archive: async (peerIndex) => {
          const delta = computeDelta(
            recipes,
            meals,
            imageHashes,
            peerIndex,
            grocery,
          );
          const images = await database.getImagesByHashes(
            delta.missingImageHashes,
          );
          return packArchive({
            recipes: delta.recipes,
            meals: delta.meals,
            images,
            grocery: delta.grocery,
          });
        },
        absorb: async (archiveText) => {
          const parsed = readArchive(archiveText);
          mergedSummary = await database.mergeArchive(parsed);
        },
      });

      if (session !== generation) return;
      stop();
      syncState.summary = mergedSummary;
      syncState.phase = 'done';
      onSynced?.();
    } catch (error) {
      if (session !== generation) return;
      if (error instanceof Unverified) fail(UNPROVEN);
      else if (error instanceof Outdated) fail(OUTDATED);
      else if (error instanceof Disconnected) fail(DISCONNECTED);
      else fail(UNSAVED);
    }
  });
}

export async function host(onSynced?: () => void): Promise<void> {
  stop();
  const session = generation;
  const code = generateCode();
  Object.assign(syncState, {
    phase: 'waiting',
    code,
    error: '',
    summary: null,
  });
  timer = setTimeout(() => fail(EXPIRED), EXPIRY);

  const started = await prepare(code, REALM).catch(() => null);
  if (session !== generation) return;
  if (!started) return fail(UNSTARTED);

  const { room, key, servers } = started;
  signal = attend(
    room,
    () => {
      if (connection) return;
      const pc = open(servers, () => fail(UNROUTABLE));
      connection = pc;
      expect();
      run(pc, channel(pc), key, onSynced);
      return {
        pc,
        end: () => {
          if (session === generation) fail(UNANSWERED);
        },
      };
    },
    lost,
  );
}

export async function connect(
  rawCode: string,
  onSynced?: () => void,
): Promise<void> {
  const code = normalizeCode(rawCode);
  if (code.length < 4) return fail(SILENT);

  stop();
  const session = generation;
  Object.assign(syncState, {
    phase: 'finding',
    error: '',
    summary: null,
  });

  const started = await prepare(code, REALM).catch(() => null);
  if (session !== generation) return;
  if (!started) return fail(UNSTARTED);

  const { room, key, servers } = started;
  const pc = open(servers, () => fail(UNROUTABLE));
  connection = pc;
  timer = setTimeout(() => fail(SILENT), WAIT);
  run(pc, channel(pc, 'recipes'), key, onSynced);
  signal = offer(
    room,
    pc,
    expect,
    () => {
      if (session !== generation) return;
      fail(syncState.phase === 'finding' ? UNSTARTED : UNANSWERED);
    },
    lost,
  );
}

export async function exportRecipeBook(): Promise<void> {
  const [recipes, meals, imageHashes, grocery] = await Promise.all([
    database.allRecipes(true),
    database.allMeals(true),
    database.allImageHashes(),
    database.getGroceryList(),
  ]);
  const images = await database.getImagesByHashes(imageHashes);
  const text = await packArchive({ recipes, meals, images, grocery });
  const date = new Date().toISOString().slice(0, 10);
  const filename = `mize-cookbook-${date}.recipebook`;
  const file = new File([text], filename, { type: 'application/json' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ files: [file], title: 'Mize Cookbook' });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importRecipeBook(file: File): Promise<MergeSummary> {
  const text = await file.text();
  const parsed = readArchive(text);
  return database.mergeArchive(parsed);
}
