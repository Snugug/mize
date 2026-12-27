/**
 * Pure URL path/query route matching and base-aware href formatting (no hash routing).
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
    }
  | { name: 'sync'; code?: string };

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');

function stripBase(pathname: string): string {
  if (BASE && pathname.startsWith(BASE)) {
    const rest = pathname.slice(BASE.length);
    return rest.startsWith('/') ? rest : `/${rest}`;
  }
  return pathname || '/';
}

export function href(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${BASE}${clean}`;
}

export function parseLocation(pathname: string, search = ''): Route {
  const rel = stripBase(pathname);
  const segments = rel.split('/').filter(Boolean);
  const params = new URLSearchParams(search);

  if (segments[0] === 'sync') {
    return segments[1]
      ? { name: 'sync', code: decodeURIComponent(segments[1]) }
      : { name: 'sync' };
  }
  if (segments[0] === 'recipe') {
    if (segments[1] === 'new') return { name: 'recipe-new' };
    const variantId = params.get('v')?.trim() || undefined;
    if (segments[1] && segments[2] === 'edit') {
      return {
        name: 'recipe-edit',
        id: decodeURIComponent(segments[1]),
        ...(variantId ? { variantId } : {}),
      };
    }
    if (segments[1]) {
      const mode = params.get('mode') === 'shop' ? 'shop' : 'cook';
      return {
        name: 'recipe-detail',
        id: decodeURIComponent(segments[1]),
        mode,
        ...(variantId ? { variantId } : {}),
      };
    }
  }
  if (segments[0] === 'meals') {
    return { name: 'meals' };
  }
  if (segments[0] === 'grocery') {
    return { name: 'grocery' };
  }
  if (segments[0] === 'meal' && segments[1]) {
    const rawMode = params.get('mode');
    const mode =
      rawMode === 'shop' ? 'shop' : rawMode === 'plan' ? 'plan' : 'cook';
    const recipeId = params.get('r') ?? undefined;
    return {
      name: 'meal-detail',
      id: decodeURIComponent(segments[1]),
      mode,
      recipeId,
    };
  }
  return { name: 'library' };
}
