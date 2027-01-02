/**
 * Defensive schema validators and sanitizers for synced/imported `.recipebook` records.
 */
import { parseIngredientLine } from '$lib/nlp/ingredients';
import { clampFutureTimestamp, isValidTimestamp } from '$lib/recipe/history';
import { isSafeId, recipeEntryKey } from '$lib/recipe/variants';
import type {
  GroceryListRecord,
  GroceryRecipeEntry,
  IngredientItem,
  ManualGroceryItem,
  MealPlanConfig,
  MealRecipeEntry,
  MealRecord,
  MealStepOverride,
  RecipeRecord,
  SerializedImageRecord,
} from '$lib/types';

export { sanitizeRecipe } from './validate-recipe';
export {
  filterLiveSessions,
  isValidSessionKey,
  sanitizeSession,
  sanitizeSessionList,
} from './validate-session';

const MAX_SCALE = 20;
const MAX_IMAGE_DIMENSION = 32768;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SAFE_IMAGE_HASH_RE = /^[a-z0-9_-]{8,128}$/i;

export const ALLOWED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/webp',
  'image/jpeg',
  'image/png',
  'image/avif',
  'image/gif',
]);

export function isAllowedImageMimeType(mimeType: unknown): mimeType is string {
  return (
    typeof mimeType === 'string' &&
    ALLOWED_IMAGE_MIME_TYPES.has(mimeType.split(';')[0].trim().toLowerCase())
  );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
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

function sanitizeMealPlan(value: unknown): MealPlanConfig | undefined {
  if (!isRecord(value)) return undefined;
  const plan: MealPlanConfig = {};

  if (value.strategy === 'auto' || value.strategy === 'conservative') {
    plan.strategy = value.strategy;
  }

  if (isRecord(value.overrides)) {
    const cleanOverrides: Record<string, MealStepOverride> = {};
    for (const [key, rawOv] of Object.entries(value.overrides)) {
      if (
        !key ||
        key.length > 160 ||
        Object.hasOwn(Object.prototype, key) ||
        !isRecord(rawOv)
      ) {
        continue;
      }
      const ov: MealStepOverride = {};
      if (
        typeof rawOv.dayOffset === 'number' &&
        Number.isFinite(rawOv.dayOffset)
      ) {
        ov.dayOffset = Math.round(rawOv.dayOffset);
      }
      if (
        typeof rawOv.minutesBeforeServe === 'number' &&
        Number.isFinite(rawOv.minutesBeforeServe)
      ) {
        ov.minutesBeforeServe = Math.round(rawOv.minutesBeforeServe);
      }
      if (typeof rawOv.order === 'number' && Number.isFinite(rawOv.order)) {
        ov.order = Math.round(rawOv.order);
      }
      if (typeof rawOv.dismissed === 'boolean') {
        ov.dismissed = rawOv.dismissed;
      }
      if (Object.keys(ov).length > 0) {
        cleanOverrides[key] = ov;
      }
    }
    if (Object.keys(cleanOverrides).length > 0) {
      plan.overrides = cleanOverrides;
    }
  }

  if (Array.isArray(value.checkedSyntheticIds)) {
    const checked = sanitizeStringList(value.checkedSyntheticIds);
    if (checked.length > 0) {
      plan.checkedSyntheticIds = checked;
    }
  }

  return Object.keys(plan).length > 0 ? plan : undefined;
}

export function isValidRecipe(value: unknown): value is RecipeRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    UUID_RE.test(value.id) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    typeof value.name === 'string' &&
    Array.isArray(value.groups) &&
    Array.isArray(value.equipment) &&
    isRecord(value.yield) &&
    typeof value.yield.min === 'number'
  );
}

export function sanitizeMeal(value: unknown): MealRecord | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.id !== 'string' ||
    !UUID_RE.test(value.id) ||
    !isValidTimestamp(value.updatedAt) ||
    typeof value.name !== 'string' ||
    !Array.isArray(value.items) ||
    !Array.isArray(value.checkedShopKeys)
  ) {
    return undefined;
  }

  const now = Date.now();
  const dedupedItems = new Map<string, MealRecipeEntry>();
  for (const rawItem of value.items) {
    if (!isRecord(rawItem)) continue;
    if (
      typeof rawItem.recipeId !== 'string' ||
      !UUID_RE.test(rawItem.recipeId) ||
      !isPositiveScale(rawItem.scale) ||
      !isValidTimestamp(rawItem.addedAt)
    ) {
      continue;
    }
    let variantId: string | undefined;
    if (rawItem.variantId !== undefined) {
      if (!isSafeId(rawItem.variantId)) continue;
      variantId = rawItem.variantId;
    }
    const excludedOptionalGroupIds = sanitizeSafeIdList(
      rawItem.excludedOptionalGroupIds,
    );
    const entry: MealRecipeEntry = {
      recipeId: rawItem.recipeId,
      ...(variantId ? { variantId } : {}),
      scale: rawItem.scale,
      addedAt: clampFutureTimestamp(rawItem.addedAt, now),
    };
    if (Array.isArray(rawItem.checkedShopKeys)) {
      entry.checkedShopKeys = sanitizeStringList(rawItem.checkedShopKeys);
    }
    if (excludedOptionalGroupIds.length > 0) {
      entry.excludedOptionalGroupIds = excludedOptionalGroupIds;
    }
    const entryKey = recipeEntryKey(entry.recipeId, entry.variantId);
    const prev = dedupedItems.get(entryKey);
    if (!prev || entry.addedAt >= prev.addedAt) {
      dedupedItems.set(entryKey, entry);
    }
  }

  const out: MealRecord = {
    id: value.id,
    updatedAt: clampFutureTimestamp(value.updatedAt, now),
    name: value.name,
    items: [...dedupedItems.values()],
    checkedShopKeys: sanitizeStringList(value.checkedShopKeys),
  };

  if (isValidTimestamp(value.deletedAt)) {
    out.deletedAt = clampFutureTimestamp(value.deletedAt, now);
  }
  if (
    typeof value.serveDate === 'string' &&
    value.serveDate.length > 0 &&
    value.serveDate.length <= 32
  ) {
    out.serveDate = value.serveDate;
  }
  if (
    typeof value.serveTime === 'string' &&
    value.serveTime.length > 0 &&
    value.serveTime.length <= 32
  ) {
    out.serveTime = value.serveTime;
  }
  if (typeof value.includeInGroceryList === 'boolean') {
    out.includeInGroceryList = value.includeInGroceryList;
  }
  const cleanPlan = sanitizeMealPlan(value.plan);
  if (cleanPlan) {
    out.plan = cleanPlan;
  }

  return out;
}

export function sanitizeGroceryList(
  value: unknown,
): GroceryListRecord | undefined {
  if (!isRecord(value)) return undefined;
  if (
    value.id !== 'global' ||
    !isValidTimestamp(value.updatedAt) ||
    value.updatedAt <= 0 ||
    !Array.isArray(value.recipes) ||
    !Array.isArray(value.manualItems)
  ) {
    return undefined;
  }

  const now = Date.now();
  const dedupedRecipes = new Map<string, GroceryRecipeEntry>();
  for (const raw of value.recipes) {
    if (!isRecord(raw)) continue;
    if (
      typeof raw.recipeId !== 'string' ||
      !UUID_RE.test(raw.recipeId) ||
      !isPositiveScale(raw.scale) ||
      !isValidTimestamp(raw.addedAt)
    ) {
      continue;
    }
    let variantId: string | undefined;
    if (raw.variantId !== undefined) {
      if (!isSafeId(raw.variantId)) continue;
      variantId = raw.variantId;
    }
    const excludedOptionalGroupIds = sanitizeSafeIdList(
      raw.excludedOptionalGroupIds,
    );
    const entry: GroceryRecipeEntry = {
      recipeId: raw.recipeId,
      ...(variantId ? { variantId } : {}),
      scale: raw.scale,
      addedAt: clampFutureTimestamp(raw.addedAt, now),
      checkedShopKeys: sanitizeStringList(raw.checkedShopKeys),
      ...(excludedOptionalGroupIds.length > 0
        ? { excludedOptionalGroupIds }
        : {}),
    };
    const entryKey = recipeEntryKey(entry.recipeId, entry.variantId);
    const prev = dedupedRecipes.get(entryKey);
    if (!prev || entry.addedAt >= prev.addedAt) {
      dedupedRecipes.set(entryKey, entry);
    }
  }

  const dedupedManual = new Map<string, ManualGroceryItem>();
  for (const raw of value.manualItems) {
    if (!isRecord(raw)) continue;
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (
      typeof raw.id !== 'string' ||
      raw.id.length === 0 ||
      text.length === 0 ||
      typeof raw.checked !== 'boolean' ||
      !isValidTimestamp(raw.addedAt)
    ) {
      continue;
    }
    dedupedManual.set(raw.id, {
      id: raw.id,
      text,
      checked: raw.checked,
      addedAt: clampFutureTimestamp(raw.addedAt, now),
    });
  }

  const extraIngredients: IngredientItem[] = [];
  if (Array.isArray(value.extraIngredients)) {
    for (const raw of value.extraIngredients) {
      if (!isRecord(raw) || typeof raw.raw !== 'string' || !raw.raw.trim()) {
        continue;
      }
      const id =
        typeof raw.id === 'string' && raw.id.length > 0
          ? raw.id
          : crypto.randomUUID();
      const parsed = parseIngredientLine(raw.raw, id);
      if (parsed.canonicalKey) extraIngredients.push(parsed);
    }
  }

  const extraCheckedShopKeys = sanitizeStringList(value.extraCheckedShopKeys);

  return {
    id: 'global',
    updatedAt: clampFutureTimestamp(value.updatedAt, now),
    recipes: [...dedupedRecipes.values()],
    ...(extraIngredients.length > 0 ? { extraIngredients } : {}),
    ...(extraCheckedShopKeys.length > 0 ? { extraCheckedShopKeys } : {}),
    manualItems: [...dedupedManual.values()],
  };
}

export function isValidSerializedImage(
  value: unknown,
): value is SerializedImageRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.hash === 'string' &&
    SAFE_IMAGE_HASH_RE.test(value.hash) &&
    !Object.hasOwn(Object.prototype, value.hash) &&
    typeof value.base64 === 'string' &&
    isAllowedImageMimeType(value.mimeType) &&
    typeof value.width === 'number' &&
    Number.isFinite(value.width) &&
    value.width > 0 &&
    value.width <= MAX_IMAGE_DIMENSION &&
    typeof value.height === 'number' &&
    Number.isFinite(value.height) &&
    value.height > 0 &&
    value.height <= MAX_IMAGE_DIMENSION
  );
}
