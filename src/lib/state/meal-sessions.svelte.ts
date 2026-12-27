/**
 * Reactive per-meal CookSessionRecord coordinator with serialized IDB writes
 * so PrepPlanView, RecipeView, and MealRail stay instantaneously in sync.
 */
import { database } from '$lib/db/client';
import { splitProcedureLines } from '$lib/nlp';
import type { CookSessionRecord, RecipeGroup, RecipeRecord } from '$lib/types';

export function validLineKeysForGroup(group: RecipeGroup): string[] {
  return splitProcedureLines(group.procedure).map(
    (_, idx) => `${group.id}:${idx}`,
  );
}

export function countValidDoneLines(
  recipe: RecipeRecord,
  session?: CookSessionRecord,
): number {
  if (!session || session.checkedGroupIds.length === 0) return 0;
  const valid = new Set<string>();
  for (const g of recipe.groups) {
    for (const key of validLineKeysForGroup(g)) valid.add(key);
  }
  let count = 0;
  for (const key of session.checkedGroupIds) {
    if (valid.has(key)) count += 1;
  }
  return count;
}

export function isGroupComplete(
  group: RecipeGroup,
  session?: CookSessionRecord,
): { done: number; total: number; allDone: boolean; partial: boolean } {
  const keys = validLineKeysForGroup(group);
  if (keys.length > 0) {
    const checked = new Set(session?.checkedGroupIds ?? []);
    const done = keys.filter((k) => checked.has(k)).length;
    return {
      done,
      total: keys.length,
      allDone: done === keys.length,
      partial: done > 0 && done < keys.length,
    };
  }
  if (group.ingredients.length > 0) {
    const checked = new Set(session?.checkedIngredientIds ?? []);
    const done = group.ingredients.filter((i) => checked.has(i.id)).length;
    return {
      done,
      total: group.ingredients.length,
      allDone: done === group.ingredients.length,
      partial: done > 0 && done < group.ingredients.length,
    };
  }
  const fallbackKey = `${group.id}:0`;
  const allDone = (session?.checkedGroupIds ?? []).includes(fallbackKey);
  return { done: allDone ? 1 : 0, total: 1, allDone, partial: false };
}

export class MealSessionsController {
  sessionsByRecipe = $state<Record<string, CookSessionRecord>>({});
  private writeChains = new Map<string, Promise<void>>();
  private localVersions = new Map<string, number>();
  private loadToken = 0;

  async load(mealId: string, recipeIds: string[]): Promise<void> {
    const token = ++this.loadToken;
    if (!mealId || recipeIds.length === 0) {
      this.sessionsByRecipe = {};
      return;
    }
    const versionSnapshot = new Map(
      recipeIds.map((rid) => [rid, this.localVersions.get(rid) ?? 0]),
    );
    const pairs = await Promise.all(
      recipeIds.map(async (rid) => {
        const key = `meal:${mealId}:${rid}`;
        await this.writeChains.get(key)?.catch(() => {});
        const saved = await database.getSession(key);
        return [rid, saved] as const;
      }),
    );
    if (token !== this.loadToken) return;
    const next: Record<string, CookSessionRecord> = {};
    for (const [rid, rec] of pairs) {
      // Preserve any optimistic local mutation made while this IDB read was in flight
      if ((this.localVersions.get(rid) ?? 0) !== (versionSnapshot.get(rid) ?? 0)) {
        const current = this.sessionsByRecipe[rid];
        if (current) next[rid] = current;
      } else if (rec) {
        next[rid] = rec;
      }
    }
    this.sessionsByRecipe = next;
  }

  syncFromRecipeView(recipeId: string, session: CookSessionRecord): void {
    this.localVersions.set(recipeId, (this.localVersions.get(recipeId) ?? 0) + 1);
    const copy: CookSessionRecord = {
      ...session,
      checkedIngredientIds: [...session.checkedIngredientIds],
      checkedGroupIds: [...session.checkedGroupIds],
      checkedShopKeys: [...session.checkedShopKeys],
    };
    if (session.excludedOptionalGroupIds?.length) {
      copy.excludedOptionalGroupIds = [...session.excludedOptionalGroupIds];
    } else {
      delete copy.excludedOptionalGroupIds;
    }
    this.sessionsByRecipe = {
      ...this.sessionsByRecipe,
      [recipeId]: copy,
    };
  }

  private enqueueWrite(record: CookSessionRecord): void {
    const prev = this.writeChains.get(record.key) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => database.putSession(record));
    this.writeChains.set(record.key, next);
  }

  private mutate(
    mealId: string,
    recipeId: string,
    scale: number,
    updater: (rec: CookSessionRecord) => void,
  ): void {
    const key = `meal:${mealId}:${recipeId}`;
    const existing = this.sessionsByRecipe[recipeId];
    const next: CookSessionRecord = {
      key,
      scale: existing?.scale || scale,
      checkedIngredientIds: [...(existing?.checkedIngredientIds ?? [])],
      checkedGroupIds: [...(existing?.checkedGroupIds ?? [])],
      checkedShopKeys: [...(existing?.checkedShopKeys ?? [])],
      ...(existing?.excludedOptionalGroupIds?.length
        ? { excludedOptionalGroupIds: [...existing.excludedOptionalGroupIds] }
        : {}),
      updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
    };
    updater(next);
    this.localVersions.set(recipeId, (this.localVersions.get(recipeId) ?? 0) + 1);
    this.sessionsByRecipe = {
      ...this.sessionsByRecipe,
      [recipeId]: next,
    };
    this.enqueueWrite(next);
  }

  toggleIngredient(
    mealId: string,
    recipeId: string,
    ingredientId: string,
    scale: number,
  ): void {
    this.mutate(mealId, recipeId, scale, (rec) => {
      rec.checkedIngredientIds = rec.checkedIngredientIds.includes(ingredientId)
        ? rec.checkedIngredientIds.filter((id) => id !== ingredientId)
        : [...rec.checkedIngredientIds, ingredientId];
    });
  }

  toggleProcedureLine(
    mealId: string,
    recipeId: string,
    lineKey: string,
    scale: number,
  ): void {
    this.mutate(mealId, recipeId, scale, (rec) => {
      rec.checkedGroupIds = rec.checkedGroupIds.includes(lineKey)
        ? rec.checkedGroupIds.filter((k) => k !== lineKey)
        : [...rec.checkedGroupIds, lineKey];
    });
  }

  toggleStepAll(
    mealId: string,
    recipeId: string,
    group: RecipeGroup,
    scale: number,
  ): void {
    this.mutate(mealId, recipeId, scale, (rec) => {
      const lineKeys = validLineKeysForGroup(group);
      if (lineKeys.length > 0) {
        const set = new Set(rec.checkedGroupIds);
        const allChecked = lineKeys.every((k) => set.has(k));
        if (allChecked) {
          for (const k of lineKeys) set.delete(k);
        } else {
          for (const k of lineKeys) set.add(k);
        }
        rec.checkedGroupIds = [...set];
        return;
      }

      if (group.ingredients.length > 0) {
        const set = new Set(rec.checkedIngredientIds);
        const allChecked = group.ingredients.every((i) => set.has(i.id));
        if (allChecked) {
          for (const i of group.ingredients) set.delete(i.id);
        } else {
          for (const i of group.ingredients) set.add(i.id);
        }
        rec.checkedIngredientIds = [...set];
        return;
      }

      const fallback = `${group.id}:0`;
      rec.checkedGroupIds = rec.checkedGroupIds.includes(fallback)
        ? rec.checkedGroupIds.filter((k) => k !== fallback)
        : [...rec.checkedGroupIds, fallback];
    });
  }
}
