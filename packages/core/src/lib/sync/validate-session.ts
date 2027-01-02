/**
 * Defensive CookSessionRecord validation, LWW deduplication, and tombstoned-entity filtering
 * for `.recipebook` exports, P2P sync, and Google Drive sync.
 */
import { clampFutureTimestamp, isValidTimestamp } from '$lib/recipe/history';
import { isSafeId, VARIANT_KEY_SEP } from '$lib/recipe/variants';
import type { CookSessionRecord, MealRecord, RecipeRecord } from '$lib/types';

const MAX_SCALE = 20;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveScale(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= MAX_SCALE
  );
}

function sanitizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function sanitizeSafeIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (isSafeId(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function isValidEntryKey(value: string): boolean {
  const sepIdx = value.indexOf(VARIANT_KEY_SEP);
  if (sepIdx === -1) return UUID_RE.test(value);
  const recipeId = value.slice(0, sepIdx);
  const variantId = value.slice(sepIdx + VARIANT_KEY_SEP.length);
  return UUID_RE.test(recipeId) && isSafeId(variantId);
}

function isValidBatchTarget(value: string): boolean {
  if (!value.startsWith('batch-')) return false;
  const body = value.slice('batch-'.length);
  const sepIdx = body.indexOf('--');
  if (sepIdx === -1) return UUID_RE.test(body);
  const recipeId = body.slice(0, sepIdx);
  const variantId = body.slice(sepIdx + 2);
  return UUID_RE.test(recipeId) && isSafeId(variantId);
}

export function isValidSessionKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.startsWith('recipe:')) {
    return isValidEntryKey(value.slice('recipe:'.length));
  }
  if (value.startsWith('meal:')) {
    const rest = value.slice('meal:'.length);
    const colonIdx = rest.indexOf(':');
    if (colonIdx === -1) return false;
    const mealId = rest.slice(0, colonIdx);
    const target = rest.slice(colonIdx + 1);
    if (!UUID_RE.test(mealId) || target.length === 0) return false;
    return isValidEntryKey(target) || isValidBatchTarget(target);
  }
  return false;
}

export function sanitizeSession(value: unknown): CookSessionRecord | undefined {
  if (!isRecord(value)) return undefined;
  if (
    !isValidSessionKey(value.key) ||
    !isPositiveScale(value.scale) ||
    !isValidTimestamp(value.updatedAt) ||
    value.updatedAt <= 0
  ) {
    return undefined;
  }

  const excluded = sanitizeSafeIdList(value.excludedOptionalGroupIds);
  return {
    key: value.key,
    scale: value.scale,
    checkedIngredientIds: sanitizeStringList(value.checkedIngredientIds),
    checkedGroupIds: sanitizeStringList(value.checkedGroupIds),
    checkedShopKeys: sanitizeStringList(value.checkedShopKeys),
    ...(excluded.length > 0 ? { excludedOptionalGroupIds: excluded } : {}),
    updatedAt: clampFutureTimestamp(value.updatedAt),
  };
}

export function sanitizeSessionList(value: unknown): CookSessionRecord[] {
  if (!Array.isArray(value)) return [];
  const byKey = new Map<string, CookSessionRecord>();
  for (const raw of value) {
    const clean = sanitizeSession(raw);
    if (!clean) continue;
    const prev = byKey.get(clean.key);
    if (!prev || clean.updatedAt > prev.updatedAt) {
      byKey.set(clean.key, clean);
    }
  }
  return [...byKey.values()];
}

export function filterLiveSessions(
  sessions: readonly CookSessionRecord[],
  recipes: readonly RecipeRecord[],
  meals: readonly MealRecord[],
): CookSessionRecord[] {
  const deletedMealIds = new Set<string>();
  for (const m of meals) {
    if (m.deletedAt) deletedMealIds.add(m.id);
  }
  const deletedRecipeIds = new Set<string>();
  for (const r of recipes) {
    if (r.deletedAt) deletedRecipeIds.add(r.id);
  }

  return sessions.filter((s) => {
    if (s.updatedAt <= 0) return false;
    if (s.key.startsWith('meal:')) {
      const rest = s.key.slice('meal:'.length);
      const colonIdx = rest.indexOf(':');
      if (colonIdx === -1) return false;
      const mealId = rest.slice(0, colonIdx);
      return !deletedMealIds.has(mealId);
    }
    if (s.key.startsWith('recipe:')) {
      const rest = s.key.slice('recipe:'.length);
      const sepIdx = rest.indexOf(VARIANT_KEY_SEP);
      const recipeId = sepIdx === -1 ? rest : rest.slice(0, sepIdx);
      return !deletedRecipeIds.has(recipeId);
    }
    return false;
  });
}
