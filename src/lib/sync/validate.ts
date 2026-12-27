/**
 * Defensive schema validators and sanitizers for synced/imported `.recipebook` records.
 */
import { parseIngredientLine } from '$lib/nlp/ingredients';
import { isSafeId, recipeEntryKey } from '$lib/recipe/variants';
import type {
  GroceryListRecord,
  GroceryRecipeEntry,
  IngredientItem,
  ManualGroceryItem,
  MealRecipeEntry,
  MealRecord,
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
    typeof value.updatedAt !== 'number' ||
    !Number.isFinite(value.updatedAt) ||
    typeof value.name !== 'string' ||
    !Array.isArray(value.items) ||
    !Array.isArray(value.checkedShopKeys)
  ) {
    return undefined;
  }

  const copy = { ...(value as unknown as MealRecord) };
  if ('deletedAt' in copy) {
    if (typeof value.deletedAt === 'number' && Number.isFinite(value.deletedAt)) {
      copy.deletedAt = value.deletedAt;
    } else {
      delete copy.deletedAt;
    }
  }
  copy.checkedShopKeys = sanitizeStringList(value.checkedShopKeys);

  if (
    'includeInGroceryList' in copy &&
    typeof copy.includeInGroceryList !== 'boolean'
  ) {
    delete copy.includeInGroceryList;
  }

  const dedupedItems = new Map<string, MealRecipeEntry>();
  for (const rawItem of value.items) {
    if (!isRecord(rawItem)) continue;
    if (
      typeof rawItem.recipeId !== 'string' ||
      !UUID_RE.test(rawItem.recipeId) ||
      !isPositiveScale(rawItem.scale) ||
      typeof rawItem.addedAt !== 'number' ||
      !Number.isFinite(rawItem.addedAt)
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
      addedAt: rawItem.addedAt,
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
  copy.items = [...dedupedItems.values()];
  return copy;
}

export function sanitizeGroceryList(
  value: unknown,
): GroceryListRecord | undefined {
  if (!isRecord(value)) return undefined;
  if (
    value.id !== 'global' ||
    typeof value.updatedAt !== 'number' ||
    !Number.isFinite(value.updatedAt) ||
    value.updatedAt <= 0 ||
    !Array.isArray(value.recipes) ||
    !Array.isArray(value.manualItems)
  ) {
    return undefined;
  }

  const dedupedRecipes = new Map<string, GroceryRecipeEntry>();
  for (const raw of value.recipes) {
    if (!isRecord(raw)) continue;
    if (
      typeof raw.recipeId !== 'string' ||
      !UUID_RE.test(raw.recipeId) ||
      !isPositiveScale(raw.scale) ||
      typeof raw.addedAt !== 'number' ||
      !Number.isFinite(raw.addedAt)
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
      addedAt: raw.addedAt,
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
      typeof raw.addedAt !== 'number' ||
      !Number.isFinite(raw.addedAt)
    ) {
      continue;
    }
    dedupedManual.set(raw.id, {
      id: raw.id,
      text,
      checked: raw.checked,
      addedAt: raw.addedAt,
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
    updatedAt: value.updatedAt,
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
    typeof value.base64 === 'string' &&
    isAllowedImageMimeType(value.mimeType) &&
    typeof value.width === 'number' &&
    typeof value.height === 'number'
  );
}
