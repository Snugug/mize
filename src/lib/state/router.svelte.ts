/**
 * Minimal hash-based router supporting zero-config static hosting and deep-link sync codes.
 */

export type Route =
  | { name: 'library' }
  | { name: 'recipe-new' }
  | { name: 'recipe-detail'; id: string; mode: 'cook' | 'shop' }
  | { name: 'recipe-edit'; id: string }
  | { name: 'meals' }
  | { name: 'meal-detail'; id: string; mode: 'cook' | 'shop'; recipeId?: string }
  | { name: 'sync'; code: string };

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#\/?/, '').trim();
  const [pathPart, queryPart] = cleaned.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const params = new URLSearchParams(queryPart ?? '');

  if (segments[0] === 'sync' && segments[1]) {
    return { name: 'sync', code: decodeURIComponent(segments[1]) };
  }
  if (segments[0] === 'recipe') {
    if (segments[1] === 'new') return { name: 'recipe-new' };
    if (segments[1] && segments[2] === 'edit') {
      return { name: 'recipe-edit', id: decodeURIComponent(segments[1]) };
    }
    if (segments[1]) {
      const mode = params.get('mode') === 'shop' ? 'shop' : 'cook';
      return { name: 'recipe-detail', id: decodeURIComponent(segments[1]), mode };
    }
  }
  if (segments[0] === 'meals') {
    return { name: 'meals' };
  }
  if (segments[0] === 'meal' && segments[1]) {
    const mode = params.get('mode') === 'shop' ? 'shop' : 'cook';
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

export const router = $state<{ route: Route }>({
  route:
    typeof window !== 'undefined'
      ? parseHash(window.location.hash)
      : { name: 'library' },
});

export function initRouter(): () => void {
  const onHashChange = (): void => {
    router.route = parseHash(window.location.hash);
  };
  window.addEventListener('hashchange', onHashChange);
  onHashChange();
  return () => window.removeEventListener('hashchange', onHashChange);
}

export function navigate(path: string): void {
  const target = path.startsWith('#') ? path : `#${path}`;
  if (window.location.hash === target) {
    router.route = parseHash(target);
  } else {
    window.location.hash = target;
  }
}
