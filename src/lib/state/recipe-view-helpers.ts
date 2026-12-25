/**
 * Pure URL builders and session/grocery coordination helpers for RecipeView.
 */
import { database } from '$lib/db/client';
import {
  getIncludedMealsForRecipe,
  resetRecipeShopKeys,
  toggleRecipeInGroceryList,
  toggleRecipeShopKey,
} from '$lib/state/grocery.svelte';
import {
  readRecipeSession,
  writeRecipeSession,
} from '$lib/state/recipe-session-queue';
import type { CookSessionRecord, GroceryRecipeEntry } from '$lib/types';

export function buildRecipeDetailUrl(
  recipeId: string,
  options?: { mode?: 'cook' | 'shop'; variantId?: string },
): string {
  const params = new URLSearchParams();
  if (options?.mode === 'shop') params.set('mode', 'shop');
  if (options?.variantId) params.set('v', options.variantId);
  const qs = params.toString();
  return `/recipe/${recipeId}${qs ? `?${qs}` : ''}`;
}

export function buildRecipeEditUrl(
  recipeId: string,
  variantId?: string,
): string {
  if (!variantId) return `/recipe/${recipeId}/edit`;
  return `/recipe/${recipeId}/edit?v=${encodeURIComponent(variantId)}`;
}

export function toggleStringInList(
  list: readonly string[],
  value: string,
): string[] {
  return list.includes(value)
    ? list.filter((v) => v !== value)
    : [...list, value];
}

export function buildCookSessionRecord(params: {
  key: string;
  scale: number;
  checkedIngredientIds: readonly string[];
  checkedGroupIds: readonly string[];
  checkedShopKeys: readonly string[];
  excludedOptionalGroupIds: readonly string[];
  updatedAt?: number;
}): CookSessionRecord {
  const record: CookSessionRecord = {
    key: params.key,
    scale: params.scale,
    checkedIngredientIds: [...params.checkedIngredientIds],
    checkedGroupIds: [...params.checkedGroupIds],
    checkedShopKeys: [...params.checkedShopKeys],
    updatedAt: params.updatedAt ?? Date.now(),
  };
  if (params.excludedOptionalGroupIds.length > 0) {
    record.excludedOptionalGroupIds = [...params.excludedOptionalGroupIds];
  }
  return record;
}

/**
 * When standalone RecipeView links through included meals, a canonical key
 * absent from every included meal (e.g. an optional step excluded in the meal
 * but included locally) falls back to local session checkmarks so every checkbox
 * remains responsive.
 */
export function shouldUseLocalShopFallback(
  embedded: boolean,
  linked: boolean,
  linkedKeys: ReadonlySet<string>,
  canonicalKey: string,
): boolean {
  return embedded || !linked || !linkedKeys.has(canonicalKey);
}

export function loadRecipeViewSession(params: {
  sessionKey: string;
  entryKey: string;
  isStandaloneSession: boolean;
}): Promise<CookSessionRecord | undefined> {
  return params.isStandaloneSession
    ? readRecipeSession(params.entryKey)
    : database.getSession(params.sessionKey);
}

export function persistRecipeViewSession(
  record: CookSessionRecord,
  options: {
    isStandaloneSession: boolean;
    onSessionChange?: (session: CookSessionRecord) => void;
    onStepsChange?: (doneCount: number) => void;
  },
): void {
  options.onSessionChange?.(record);
  if (options.isStandaloneSession) {
    void writeRecipeSession(record);
  } else {
    void database.putSession(record);
  }
  options.onStepsChange?.(record.checkedGroupIds.length);
}

export function toggleStandaloneGroceryEntry(params: {
  recipeId: string;
  variantId?: string;
  standaloneEntry?: GroceryRecipeEntry;
  activeScale: number;
  checkedShopKeys: string[];
  activeExcludedOptionalIds: readonly string[];
  onDisconnect: (preserved: {
    scale: number;
    checkedShopKeys: string[];
    excludedOptionalGroupIds: string[];
  }) => void;
}): void {
  if (params.standaloneEntry) {
    params.onDisconnect({
      scale: params.activeScale,
      checkedShopKeys: [...params.standaloneEntry.checkedShopKeys],
      excludedOptionalGroupIds: [
        ...(params.standaloneEntry.excludedOptionalGroupIds ?? []),
      ],
    });
    void toggleRecipeInGroceryList(params.recipeId, undefined, undefined, {
      variantId: params.variantId,
    });
    return;
  }
  const seed =
    getIncludedMealsForRecipe(params.recipeId, params.variantId).length > 0
      ? undefined
      : params.checkedShopKeys;
  void toggleRecipeInGroceryList(params.recipeId, params.activeScale, seed, {
    variantId: params.variantId,
    excludedOptionalGroupIds: params.activeExcludedOptionalIds,
  });
}

export async function toggleViewShopKey(params: {
  recipeId: string;
  key: string;
  embedded: boolean;
  linked: boolean;
  linkedKeys: ReadonlySet<string>;
  standalone: boolean;
  activeScale: number;
  variantId?: string;
  excludedOptionalGroupIds: readonly string[];
  localCheckedKeys: readonly string[];
  setLocalCheckedKeys: (next: string[]) => void;
  persistLocal: () => void;
}): Promise<void> {
  if (
    !shouldUseLocalShopFallback(
      params.embedded,
      params.linked,
      params.linkedKeys,
      params.key,
    )
  ) {
    const next = await toggleRecipeShopKey(
      params.recipeId,
      params.key,
      params.activeScale,
      {
        variantId: params.variantId,
        excludedOptionalGroupIds: params.excludedOptionalGroupIds,
      },
    );
    if (params.standalone) params.setLocalCheckedKeys(next);
    return;
  }
  params.setLocalCheckedKeys(
    toggleStringInList(params.localCheckedKeys, params.key),
  );
  params.persistLocal();
}

export async function resetViewShopKeys(params: {
  recipeId: string;
  embedded: boolean;
  linked: boolean;
  standalone: boolean;
  activeScale: number;
  variantId?: string;
  excludedOptionalGroupIds: readonly string[];
  localCheckedCount: number;
  clearLocalCheckedKeys: () => void;
  persistLocal: () => void;
}): Promise<void> {
  if (!params.embedded && params.linked) {
    await resetRecipeShopKeys(params.recipeId, params.activeScale, {
      variantId: params.variantId,
      excludedOptionalGroupIds: params.excludedOptionalGroupIds,
    });
    params.clearLocalCheckedKeys();
    if (!params.standalone && params.localCheckedCount > 0) {
      params.persistLocal();
    }
    return;
  }
  params.clearLocalCheckedKeys();
  params.persistLocal();
}
