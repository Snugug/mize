/**
 * Bounded defensive sanitizer for synced/imported RecipeRevision[] history arrays.
 */
import {
  clampFutureTimestamp,
  isValidTimestamp,
  MAX_RECIPE_HISTORY,
  normalizeRevisionComment,
} from '$lib/recipe/history';
import { isSafeId } from '$lib/recipe/variants';
import type {
  RecipeGroup,
  RecipeRevision,
  RecipeSnapshot,
  RecipeVariant,
} from '$lib/types';
import {
  sanitizeDifficulty,
  sanitizeEquipmentList,
  sanitizeYield,
} from './validate-recipe-fields';

const SAFE_IMAGE_HASH_RE = /^[a-z0-9_-]{8,128}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface SnapshotSanitizers {
  sanitizeGroup: (value: unknown) => RecipeGroup | undefined;
  sanitizeVariant: (value: unknown) => RecipeVariant | undefined;
}

function sanitizeSnapshot(
  value: unknown,
  helpers: SnapshotSanitizers,
): RecipeSnapshot | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.name !== 'string' || !Array.isArray(value.groups)) {
    return undefined;
  }
  const yieldSpec = sanitizeYield(value.yield);
  if (!yieldSpec) return undefined;

  const seenGroups = new Set<string>();
  const groups: RecipeGroup[] = [];
  for (const rawGroup of value.groups) {
    const clean = helpers.sanitizeGroup(rawGroup);
    if (!clean || seenGroups.has(clean.id)) continue;
    seenGroups.add(clean.id);
    groups.push(clean);
  }

  const snapshot: RecipeSnapshot = {
    name: value.name,
    source: typeof value.source === 'string' ? value.source : '',
    yield: yieldSpec,
    difficulty: sanitizeDifficulty(value.difficulty),
    equipment: sanitizeEquipmentList(value.equipment),
    groups,
  };

  if (typeof value.imageHash === 'string') {
    const rawHash = value.imageHash.trim();
    if (
      SAFE_IMAGE_HASH_RE.test(rawHash) &&
      !Object.hasOwn(Object.prototype, rawHash)
    ) {
      snapshot.imageHash = rawHash;
    }
  }

  if (Array.isArray(value.variants)) {
    const seenVariants = new Set<string>();
    const variants: RecipeVariant[] = [];
    for (const rawVar of value.variants) {
      const cleanVar = helpers.sanitizeVariant(rawVar);
      if (!cleanVar || seenVariants.has(cleanVar.id)) continue;
      seenVariants.add(cleanVar.id);
      variants.push(cleanVar);
    }
    if (variants.length > 0) {
      snapshot.variants = variants;
    }
  }

  return snapshot;
}

const MAX_RAW_HISTORY_SCAN = 2000;

export function sanitizeRecipeHistory(
  value: unknown,
  helpers: SnapshotSanitizers,
): RecipeRevision[] | undefined {
  if (!Array.isArray(value)) return undefined;

  const now = Date.now();
  // Lightweight candidate pre-filter + sort before deep snapshot sanitization (DoS bound)
  const candidatesById = new Map<
    string,
    { id: string; savedAt: number; raw: Record<string, unknown> }
  >();
  const scanLimit = Math.min(value.length, MAX_RAW_HISTORY_SCAN);
  for (let i = 0; i < scanLimit; i += 1) {
    const entry = value[i];
    if (!isRecord(entry)) continue;
    if (
      !isSafeId(entry.id) ||
      !isValidTimestamp(entry.savedAt) ||
      entry.savedAt <= 0 ||
      !isRecord(entry.snapshot) ||
      typeof entry.snapshot.name !== 'string' ||
      !Array.isArray(entry.snapshot.groups) ||
      !isRecord(entry.snapshot.yield)
    ) {
      continue;
    }
    if (!candidatesById.has(entry.id)) {
      candidatesById.set(entry.id, {
        id: entry.id,
        savedAt: clampFutureTimestamp(entry.savedAt, now),
        raw: entry,
      });
    }
  }

  const sortedCandidates = [...candidatesById.values()]
    .sort((a, b) => b.savedAt - a.savedAt || b.id.localeCompare(a.id))
    .slice(0, MAX_RECIPE_HISTORY * 2);

  const out: RecipeRevision[] = [];
  for (const cand of sortedCandidates) {
    if (out.length >= MAX_RECIPE_HISTORY) break;
    const snapshot = sanitizeSnapshot(cand.raw.snapshot, helpers);
    if (!snapshot) continue;
    const comment = normalizeRevisionComment(
      typeof cand.raw.comment === 'string' ? cand.raw.comment : undefined,
    );
    out.push({
      id: cand.id,
      savedAt: cand.savedAt,
      ...(comment ? { comment } : {}),
      snapshot,
    });
  }

  return out.length > 0 ? out : undefined;
}
