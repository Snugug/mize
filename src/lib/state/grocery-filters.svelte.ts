/**
 * Sticky grocery list filters backed by localStorage:
 * - `hidePurchased` is shared reactively across all grocery lists (Global, Meal, Recipe).
 * - Per-list filters (`query`, `mealIds`, `recipeIds`) persist per scope (`global`, `meal:<id>`, `recipe:<id>`).
 */

const HIDE_PURCHASED_KEY = 'mize:grocery:hide-purchased';
const SCOPE_PREFIX = 'mize:grocery:filters:';

export interface GroceryScopeFilters {
  query: string;
  mealIds: string[];
  recipeIds: string[];
}

const EMPTY_SCOPE_FILTERS: GroceryScopeFilters = {
  query: '',
  mealIds: [],
  recipeIds: [],
};

function getStorage(): Storage | undefined {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : undefined;
  } catch {
    return undefined;
  }
}

function readHidePurchasedFromStorage(): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    return storage.getItem(HIDE_PURCHASED_KEY) === '1';
  } catch {
    return false;
  }
}

function sanitizeIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry || seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
  }
  return out;
}

export const groceryFilters = $state({
  hidePurchased: readHidePurchasedFromStorage(),
});

export function syncGroceryFiltersFromStorage(): void {
  groceryFilters.hidePurchased = readHidePurchasedFromStorage();
}

export function setHidePurchased(next: boolean): void {
  const value = Boolean(next);
  groceryFilters.hidePurchased = value;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(HIDE_PURCHASED_KEY, value ? '1' : '0');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function readGroceryScopeFilters(scopeKey: string): GroceryScopeFilters {
  const storage = getStorage();
  if (!storage || !scopeKey) {
    return { ...EMPTY_SCOPE_FILTERS, mealIds: [], recipeIds: [] };
  }
  try {
    const raw = storage.getItem(`${SCOPE_PREFIX}${scopeKey}`);
    if (!raw) return { query: '', mealIds: [], recipeIds: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { query: '', mealIds: [], recipeIds: [] };
    }
    const rec = parsed as Record<string, unknown>;
    return {
      query: typeof rec.query === 'string' ? rec.query : '',
      mealIds: sanitizeIdList(rec.mealIds),
      recipeIds: sanitizeIdList(rec.recipeIds),
    };
  } catch {
    return { query: '', mealIds: [], recipeIds: [] };
  }
}

export function writeGroceryScopeFilters(
  scopeKey: string,
  filters: GroceryScopeFilters,
): void {
  const storage = getStorage();
  if (!storage || !scopeKey) return;

  const normalized: GroceryScopeFilters = {
    query: typeof filters.query === 'string' ? filters.query : '',
    mealIds: sanitizeIdList(filters.mealIds),
    recipeIds: sanitizeIdList(filters.recipeIds),
  };

  const isEmpty =
    normalized.query.length === 0 &&
    normalized.mealIds.length === 0 &&
    normalized.recipeIds.length === 0;

  try {
    if (isEmpty) {
      storage.removeItem(`${SCOPE_PREFIX}${scopeKey}`);
    } else {
      storage.setItem(`${SCOPE_PREFIX}${scopeKey}`, JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearGroceryScopeFilters(scopeKey: string): void {
  const storage = getStorage();
  if (!storage || !scopeKey) return;
  try {
    storage.removeItem(`${SCOPE_PREFIX}${scopeKey}`);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
