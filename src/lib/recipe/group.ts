/**
 * Pure RecipeGroup factory with zero state/IndexedDB dependencies.
 */
import type { RecipeGroup } from '$lib/types';

export function emptyGroup(): RecipeGroup {
  return {
    id: crypto.randomUUID(),
    ingredients: [],
    procedure: '',
    times: {},
  };
}
