/**
 * Pure embedded recipe change-history lifecycle: snapshot extraction,
 * deterministic revision recording, history union merging, compact sync
 * digests, and timestamp formatting.
 */
import type { RecipeRecord, RecipeRevision, RecipeSnapshot } from '$lib/types';
import { snapshotsEqual } from './history-canonical';

export {
  canonicalizeEquipment,
  canonicalizeSnapshot,
  normalizeProcedureText,
  snapshotsEqual,
} from './history-canonical';

export const MAX_RECIPE_HISTORY = 50;
export const MAX_REVISION_COMMENT_LENGTH = 500;
export const MAX_VALID_TIMESTAMP = 8_640_000_000_000_000;
export const MAX_FUTURE_CLOCK_SKEW_MS = 7 * 24 * 60 * 60 * 1000;

export function isValidTimestamp(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Math.abs(value) <= MAX_VALID_TIMESTAMP
  );
}

/**
 * Clamps unreasonably far-future timestamps (> now + 7 days) back to `now`
 * to prevent LWW tombstone/record pinning from malicious sync peers.
 */
export function clampFutureTimestamp(ts: number, now: number = Date.now()): number {
  return ts > now + MAX_FUTURE_CLOCK_SKEW_MS ? now : ts;
}

function clonePlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function makeBaselineRevisionId(
  recipeId: string,
  updatedAt: number,
): string {
  const ts = Number.isFinite(updatedAt) ? Math.max(0, Math.floor(updatedAt)) : 0;
  return `baseline-${recipeId}-${ts}`;
}

export function normalizeRevisionComment(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return undefined;
  return normalized.slice(0, MAX_REVISION_COMMENT_LENGTH);
}

export function extractRecipeSnapshot(recipe: RecipeRecord): RecipeSnapshot {
  const plain = clonePlain(recipe);
  const snapshot: RecipeSnapshot = {
    name: plain.name,
    source: plain.source,
    yield: plain.yield,
    difficulty: plain.difficulty,
    equipment: plain.equipment,
    ...(plain.imageHash ? { imageHash: plain.imageHash } : {}),
    groups: plain.groups,
  };
  if (plain.variants && plain.variants.length > 0) {
    snapshot.variants = plain.variants;
  }
  return snapshot;
}

function fnv1a32(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function computeHistoryDigest(
  history?: readonly RecipeRevision[],
): string {
  if (!history || history.length === 0) return '';
  const sortedIds = [...new Set(history.map((r) => r.id))].sort().join('|');
  return `${fnv1a32(sortedIds, 0x811c9dc5)}${fnv1a32(sortedIds, 0x9e3779b1)}`;
}

export function effectiveHistoryForMerge(recipe: RecipeRecord): RecipeRevision[] {
  if (recipe.deletedAt !== undefined) return [];
  const liveSnapshot = extractRecipeSnapshot(recipe);
  const existing = recipe.history ? clonePlain(recipe.history) : [];
  if (existing.length === 0) {
    return [
      {
        id: makeBaselineRevisionId(recipe.id, recipe.updatedAt),
        savedAt: recipe.updatedAt,
        snapshot: liveSnapshot,
      },
    ];
  }
  if (!snapshotsEqual(existing[0].snapshot, liveSnapshot)) {
    const baseId = makeBaselineRevisionId(recipe.id, recipe.updatedAt);
    const baselineId = existing.some((r) => r.id === baseId)
      ? `${baseId}-live`
      : baseId;
    if (!existing.some((r) => r.id === baselineId)) {
      return [
        {
          id: baselineId,
          savedAt: Math.max(recipe.updatedAt, existing[0].savedAt + 1),
          snapshot: liveSnapshot,
        },
        ...existing,
      ].slice(0, MAX_RECIPE_HISTORY);
    }
  }
  return existing;
}

export function mergeRecipeHistory(
  primary?: readonly RecipeRevision[],
  secondary?: readonly RecipeRevision[],
): RecipeRevision[] | undefined {
  const byId = new Map<string, RecipeRevision>();
  const primaryHeadId = primary?.[0]?.id;

  const insert = (list?: readonly RecipeRevision[]) => {
    if (!list) return;
    for (const rev of list) {
      const prev = byId.get(rev.id);
      if (!prev) {
        byId.set(rev.id, clonePlain(rev));
      } else if (!prev.comment && rev.comment) {
        byId.set(rev.id, { ...prev, comment: rev.comment });
      }
    }
  };

  insert(primary);
  insert(secondary);

  if (byId.size === 0) return undefined;

  return [...byId.values()]
    .sort((a, b) => {
      if (primaryHeadId) {
        if (a.id === primaryHeadId) return -1;
        if (b.id === primaryHeadId) return 1;
      }
      if (b.savedAt !== a.savedAt) return b.savedAt - a.savedAt;
      return b.id.localeCompare(a.id);
    })
    .slice(0, MAX_RECIPE_HISTORY);
}

export function recordRecipeRevision(
  existing: RecipeRecord | undefined,
  next: RecipeRecord,
  options?: { comment?: string; now?: number },
): { record: RecipeRecord; changed: boolean } {
  const comment = normalizeRevisionComment(options?.comment);
  const nextClean = clonePlain(next);
  delete nextClean.deletedAt;
  const nextSnapshot = extractRecipeSnapshot(nextClean);

  const liveExisting =
    existing && existing.deletedAt === undefined ? clonePlain(existing) : undefined;
  const prior = liveExisting ? effectiveHistoryForMerge(liveExisting) : [];

  if (
    liveExisting &&
    prior.length > 0 &&
    snapshotsEqual(prior[0].snapshot, nextSnapshot) &&
    !comment
  ) {
    return { record: liveExisting, changed: false };
  }

  const floor = Math.max(
    existing?.updatedAt ?? 0,
    prior[0]?.savedAt ?? 0,
  );
  const savedAt = Math.max(options?.now ?? Date.now(), floor + 1);
  const revision: RecipeRevision = {
    id: crypto.randomUUID(),
    savedAt,
    ...(comment ? { comment } : {}),
    snapshot: nextSnapshot,
  };

  const history = [revision, ...prior].slice(0, MAX_RECIPE_HISTORY);
  return {
    record: {
      ...nextClean,
      updatedAt: savedAt,
      history,
    },
    changed: true,
  };
}

export function getDisplayHistory(recipe: RecipeRecord): RecipeRevision[] {
  return effectiveHistoryForMerge(recipe);
}

export function formatRevisionDate(
  ts: number,
  now: number = Date.now(),
): { primary: string; full: string; iso: string } {
  if (!isValidTimestamp(ts)) {
    return { primary: 'Unknown date', full: 'Unknown date', iso: '' };
  }
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) {
    return { primary: 'Unknown date', full: 'Unknown date', iso: '' };
  }
  const iso = date.toISOString();
  const time = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
  const full = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);

  const nowDate = new Date(now);
  const sameDay =
    date.getFullYear() === nowDate.getFullYear() &&
    date.getMonth() === nowDate.getMonth() &&
    date.getDate() === nowDate.getDate();

  if (sameDay) {
    return { primary: `Today, ${time}`, full, iso };
  }

  const yesterday = new Date(nowDate);
  yesterday.setDate(nowDate.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) {
    return { primary: `Yesterday, ${time}`, full, iso };
  }

  const sameYear = date.getFullYear() === nowDate.getFullYear();
  const datePart = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);

  return { primary: `${datePart}, ${time}`, full, iso };
}

export function formatShortRevisionDate(ts: number): string {
  if (!isValidTimestamp(ts)) return 'Unknown date';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}
