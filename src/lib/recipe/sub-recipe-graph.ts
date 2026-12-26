/**
 * Graph utilities for sub-recipe references: cycle detection, back-references,
 * presence checks, and scale badge formatting.
 */
import type { RecipeRecord } from '$lib/types';

export function formatScaleBadge(scale: number): string {
  if (Math.abs(scale - 0.5) < 0.001) return '½×';
  if (Math.abs(scale - 0.25) < 0.001) return '¼×';
  if (Math.abs(scale - 1.5) < 0.001) return '1½×';
  return `${Number.isInteger(scale) ? scale : Number(scale.toFixed(2))}×`;
}

export function hasAnySubRecipe(recipe: RecipeRecord): boolean {
  if (recipe.groups.some((g) => Boolean(g.subRecipe))) return true;
  return (recipe.variants ?? []).some(
    (v) =>
      Object.values(v.overrides).some((ov) => Boolean(ov.subRecipe)) ||
      v.insertedGroups.some((ins) => Boolean(ins.group.subRecipe)),
  );
}

function collectReferencedIds(rec: RecipeRecord): string[] {
  const ids = new Set<string>();
  for (const g of rec.groups) {
    if (g.subRecipe?.recipeId) ids.add(g.subRecipe.recipeId);
  }
  for (const v of rec.variants ?? []) {
    for (const ov of Object.values(v.overrides)) {
      if (ov.subRecipe?.recipeId) ids.add(ov.subRecipe.recipeId);
    }
    for (const ins of v.insertedGroups) {
      if (ins.group.subRecipe?.recipeId) ids.add(ins.group.subRecipe.recipeId);
    }
  }
  return [...ids];
}

export function detectCycle(
  parentId: string,
  candidateId: string,
  recipeMap: ReadonlyMap<string, RecipeRecord>,
): string[] | null {
  if (parentId === candidateId) return [parentId, candidateId];

  const dfs = (currentId: string, path: string[]): string[] | null => {
    const rec = recipeMap.get(currentId);
    if (!rec) return null;
    for (const nextId of collectReferencedIds(rec)) {
      if (nextId === parentId) return [...path, nextId];
      if (path.includes(nextId)) continue;
      const hit = dfs(nextId, [...path, nextId]);
      if (hit) return hit;
    }
    return null;
  };

  return dfs(candidateId, [parentId, candidateId]);
}

export function getBackReferences(
  targetId: string,
  recipes: readonly RecipeRecord[],
): RecipeRecord[] {
  return recipes.filter(
    (r) => r.id !== targetId && collectReferencedIds(r).includes(targetId),
  );
}
