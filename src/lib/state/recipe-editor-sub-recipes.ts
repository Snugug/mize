/**
 * Pure picker-target helpers for applying a selected sub-recipe (or variant)
 * to a base step, variant override, variant inserted step, or new insertion slot.
 */
import { recipeEntryKey } from '$lib/recipe/variants';
import type { RecipeEditorController } from '$lib/state/recipe-editor.svelte';
import type { RecipeGroup, RecipeVariant } from '$lib/types';

export type SubRecipePickerTarget =
  | { kind: 'insert-base'; index: number }
  | { kind: 'insert-variant'; variantId: string; afterGroupId: string | null }
  | { kind: 'base'; index: number }
  | { kind: 'override'; variantId: string; baseGroupId: string }
  | { kind: 'inserted'; variantId: string; groupId: string };

export function getPickerSelectedKey(
  target: SubRecipePickerTarget | null,
  groups: readonly RecipeGroup[],
  variants: readonly RecipeVariant[],
): string | undefined {
  if (
    !target ||
    target.kind === 'insert-base' ||
    target.kind === 'insert-variant'
  ) {
    return undefined;
  }
  if (target.kind === 'base') {
    const ref = groups[target.index]?.subRecipe;
    return ref ? recipeEntryKey(ref.recipeId, ref.variantId) : undefined;
  }
  const v = variants.find((item) => item.id === target.variantId);
  if (!v) return undefined;
  const ref =
    target.kind === 'override'
      ? v.overrides[target.baseGroupId]?.subRecipe
      : v.insertedGroups.find((ins) => ins.group.id === target.groupId)?.group
          .subRecipe;
  return ref ? recipeEntryKey(ref.recipeId, ref.variantId) : undefined;
}

export function applySubRecipeSelection(
  editor: RecipeEditorController,
  target: SubRecipePickerTarget | null,
  targetRecipeId: string,
  targetVariantId?: string,
): void {
  if (!target) return;
  const makeRef = (scale: number) => ({
    recipeId: targetRecipeId,
    ...(targetVariantId ? { variantId: targetVariantId } : {}),
    scale,
  });

  if (target.kind === 'insert-base') {
    editor.insertGroupAt(target.index, makeRef(1));
    return;
  }
  if (target.kind === 'insert-variant') {
    editor.insertVariantStep(target.variantId, target.afterGroupId, makeRef(1));
    return;
  }
  if (target.kind === 'base') {
    const cur = editor.groups[target.index];
    if (!cur) return;
    editor.updateGroup(target.index, {
      ...cur,
      subRecipe: makeRef(cur.subRecipe?.scale ?? 1),
    });
    return;
  }
  const v = editor.variants.find((item) => item.id === target.variantId);
  if (!v) return;
  if (target.kind === 'override') {
    const ov = v.overrides[target.baseGroupId];
    if (!ov) return;
    editor.updateVariantOverride(v.id, target.baseGroupId, {
      id: target.baseGroupId,
      ...ov,
      subRecipe: makeRef(ov.subRecipe?.scale ?? 1),
    });
  } else {
    const ins = v.insertedGroups.find((i) => i.group.id === target.groupId);
    if (!ins) return;
    editor.updateInsertedStep(v.id, target.groupId, {
      ...ins.group,
      subRecipe: makeRef(ins.group.subRecipe?.scale ?? 1),
    });
  }
}
