/**
 * Pure URL path/query route matching and base-aware href formatting (no hash routing).
 * Handles web root paths, Vite relative bases (`./`), iOS `mize-app://app/...`,
 * and Android `https://appassets.androidplatform.net/assets/web/...` origins cleanly.
 */

export type Route =
  | { name: 'library' }
  | { name: 'recipe-new' }
  | { name: 'recipe-detail'; id: string; mode: 'cook' | 'shop'; variantId?: string }
  | { name: 'recipe-edit'; id: string; variantId?: string }
  | { name: 'meals' }
  | { name: 'grocery' }
  | {
      name: 'meal-detail';
      id: string;
      mode: 'cook' | 'shop' | 'plan';
      recipeId?: string;
    };

const ANDROID_ASSET_ORIGIN = 'https://appassets.androidplatform.net';
const ANDROID_ASSET_PREFIX = '/assets/web';

function normalizeStaticBase(rawBase: string | undefined): string {
  const trimmed = (rawBase || '/').trim();
  if (!trimmed || trimmed === '/' || trimmed === './' || trimmed === '.') {
    return '';
  }
  const withoutTrailing = trimmed.replace(/\/+$/, '');
  return withoutTrailing.startsWith('/') ? withoutTrailing : `/${withoutTrailing}`;
}

const STATIC_BASE = normalizeStaticBase(import.meta.env.BASE_URL);

function getActiveBase(): string {
  if (STATIC_BASE) return STATIC_BASE;
  if (
    typeof window !== 'undefined' &&
    window.location?.origin === ANDROID_ASSET_ORIGIN &&
    window.location.pathname?.startsWith(`${ANDROID_ASSET_PREFIX}/`)
  ) {
    return ANDROID_ASSET_PREFIX;
  }
  if (
    typeof window !== 'undefined' &&
    window.location?.origin === ANDROID_ASSET_ORIGIN &&
    window.location.pathname === ANDROID_ASSET_PREFIX
  ) {
    return ANDROID_ASSET_PREFIX;
  }
  return '';
}

function stripBase(pathname: string): string {
  let clean = pathname || '/';
  const base = getActiveBase();
  if (base && (clean === base || clean.startsWith(`${base}/`))) {
    const rest = clean.slice(base.length);
    clean = rest.startsWith('/') ? rest : `/${rest}`;
  } else if (
    clean === ANDROID_ASSET_PREFIX ||
    clean.startsWith(`${ANDROID_ASSET_PREFIX}/`)
  ) {
    const rest = clean.slice(ANDROID_ASSET_PREFIX.length);
    clean = rest.startsWith('/') ? rest : `/${rest}`;
  }
  if (clean === '/index.html') return '/';
  if (clean.endsWith('/index.html')) {
    clean = clean.slice(0, -'/index.html'.length) || '/';
  }
  return clean || '/';
}

export function relativeLocation(pathname: string, search = ''): string {
  const rel = stripBase(pathname);
  const cleanSearch = search
    ? search.startsWith('?')
      ? search
      : `?${search}`
    : '';
  return `${rel}${cleanSearch}`;
}

export function isPersistableLocation(location: string): boolean {
  if (!location.startsWith('/') || location.startsWith('//')) return false;
  const pathname = location.split(/[?#]/, 1)[0] || '/';
  if (/^\/(?:about|privacy)(?:\/|\.html)?$/i.test(pathname)) return false;
  if (/^\/sync(?:\/|$)/i.test(pathname)) return false;
  return true;
}

export function safeDecodeURIComponent(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function parseSyncDeepLink(pathname: string): string | undefined {
  const segments = stripBase(pathname).split('/').filter(Boolean);
  if (segments[0] === 'sync' && segments[1]) {
    const decoded = safeDecodeURIComponent(segments[1]);
    return decoded || undefined;
  }
  return undefined;
}

export function href(path: string): string {
  const trimmed = path.trim();
  if (
    !trimmed ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('\\\\') ||
    trimmed.startsWith('/\\') ||
    trimmed.startsWith('\\/') ||
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
  ) {
    return `${getActiveBase()}/`;
  }
  const clean = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${getActiveBase()}${clean}`;
}

export function parseLocation(pathname: string, search = ''): Route {
  const rel = stripBase(pathname);
  const segments = rel.split('/').filter(Boolean);
  const params = new URLSearchParams(search);

  if (segments[0] === 'recipe') {
    if (segments[1] === 'new') return { name: 'recipe-new' };
    const variantId = params.get('v')?.trim() || undefined;
    if (segments[1] && segments[2] === 'edit') {
      const id = safeDecodeURIComponent(segments[1]);
      if (id) {
        return {
          name: 'recipe-edit',
          id,
          ...(variantId ? { variantId } : {}),
        };
      }
      return { name: 'library' };
    }
    if (segments[1]) {
      const id = safeDecodeURIComponent(segments[1]);
      if (id) {
        const mode = params.get('mode') === 'shop' ? 'shop' : 'cook';
        return {
          name: 'recipe-detail',
          id,
          mode,
          ...(variantId ? { variantId } : {}),
        };
      }
      return { name: 'library' };
    }
  }
  if (segments[0] === 'meals') {
    return { name: 'meals' };
  }
  if (segments[0] === 'grocery') {
    return { name: 'grocery' };
  }
  if (segments[0] === 'meal' && segments[1]) {
    const id = safeDecodeURIComponent(segments[1]);
    if (id) {
      const rawMode = params.get('mode');
      const mode =
        rawMode === 'shop' ? 'shop' : rawMode === 'plan' ? 'plan' : 'cook';
      const recipeId = params.get('r') ?? undefined;
      return {
        name: 'meal-detail',
        id,
        mode,
        recipeId,
      };
    }
  }
  return { name: 'library' };
}
