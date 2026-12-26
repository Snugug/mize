/**
 * Editable extension recipe draft, deterministic `RecipeRecord` builder (stable ID + monotonic LWW timestamp),
 * and single-recipe `.mizerecipe` Blob download helper.
 */
import { normalizeEquipmentItems } from '$lib/import/mapper';
import type { ImportedRecipeFields } from '$lib/import/schema';
import { parseYieldString } from '$lib/nlp';
import { emptyGroup } from '$lib/recipe/group';
import { makeRecipeFilename, packSingleRecipe } from '$lib/recipe/pack';
import type {
  Difficulty,
  ImageRecord,
  IngredientItem,
  RecipeGroup,
  RecipeRecord,
} from '$lib/types';

export interface ExtensionDraft {
  id: string;
  lastUpdatedAt: number;
  name: string;
  source: string;
  yieldInput: string;
  difficulty: Difficulty;
  equipmentInput: string;
  groups: RecipeGroup[];
}

function cloneIngredient(item: IngredientItem): IngredientItem {
  return {
    id: item.id,
    raw: item.raw,
    ...(item.amount
      ? {
          amount: {
            min: item.amount.min,
            ...(item.amount.max !== undefined ? { max: item.amount.max } : {}),
          },
        }
      : {}),
    ...(item.unit !== undefined ? { unit: item.unit } : {}),
    name: item.name,
    ...(item.prep !== undefined ? { prep: item.prep } : {}),
    canonicalKey: item.canonicalKey,
    scalable: item.scalable,
    ...(item.alternatives
      ? { alternatives: item.alternatives.map(cloneIngredient) }
      : {}),
  };
}

function cloneGroup(group: RecipeGroup): RecipeGroup {
  return {
    id: group.id || crypto.randomUUID(),
    ...(group.title ? { title: group.title } : {}),
    ingredients: group.ingredients.map(cloneIngredient),
    procedure: group.procedure,
    times: {
      ...(group.times.active ? { active: { ...group.times.active } } : {}),
      ...(group.times.inactive
        ? { inactive: { ...group.times.inactive } }
        : {}),
      ...(group.times.rest ? { rest: { ...group.times.rest } } : {}),
      ...(group.times.manual !== undefined
        ? { manual: group.times.manual }
        : {}),
      ...(group.times.manualFields
        ? { manualFields: { ...group.times.manualFields } }
        : {}),
    },
    ...(group.makeAhead ? { makeAhead: { ...group.makeAhead } } : {}),
  };
}

export function createDraftFromImported(
  fields: ImportedRecipeFields,
  prevDraftId?: string,
  prevUpdatedAt = 0,
): ExtensionDraft {
  return {
    id: prevDraftId ?? crypto.randomUUID(),
    lastUpdatedAt: prevUpdatedAt,
    name: fields.name,
    source: fields.source,
    yieldInput: fields.yieldInput,
    difficulty: fields.difficulty,
    equipmentInput: fields.equipmentInput,
    groups:
      fields.groups.length > 0
        ? fields.groups.map(cloneGroup)
        : [emptyGroup()],
  };
}

export function buildRecipeRecord(
  draft: ExtensionDraft,
  imageHash?: string,
): { recipe: RecipeRecord; updatedAt: number } {
  const updatedAt = Math.max(Date.now(), draft.lastUpdatedAt + 1);
  const equipment = normalizeEquipmentItems(
    draft.equipmentInput
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

  const nonEmptyGroups = draft.groups
    .filter((g) => g.ingredients.length > 0 || g.procedure.trim().length > 0)
    .map((g) => {
      const cloned = cloneGroup(g);
      return {
        ...cloned,
        procedure: cloned.procedure.trim(),
      };
    });

  const recipe: RecipeRecord = {
    id: draft.id,
    updatedAt,
    name: draft.name.trim() || 'Untitled Recipe',
    source: draft.source.trim(),
    yield: parseYieldString(draft.yieldInput),
    difficulty: draft.difficulty,
    equipment,
    ...(imageHash ? { imageHash } : {}),
    rating: 0,
    favorite: false,
    groups: nonEmptyGroups.length > 0 ? nonEmptyGroups : [emptyGroup()],
  };

  return { recipe, updatedAt };
}

export function withUpdatedGroup(
  draft: ExtensionDraft,
  index: number,
  next: RecipeGroup,
): ExtensionDraft {
  const groups = draft.groups.slice();
  groups[index] = next;
  return { ...draft, groups };
}

export function withMovedGroup(
  draft: ExtensionDraft,
  index: number,
  delta: -1 | 1,
): ExtensionDraft {
  const target = index + delta;
  if (target < 0 || target >= draft.groups.length) return draft;
  const groups = draft.groups.slice();
  const [moved] = groups.splice(index, 1);
  groups.splice(target, 0, moved);
  return { ...draft, groups };
}

export function withRemovedGroup(
  draft: ExtensionDraft,
  index: number,
): ExtensionDraft {
  if (draft.groups.length <= 1) return draft;
  return { ...draft, groups: draft.groups.filter((_, i) => i !== index) };
}

export function withAddedGroup(draft: ExtensionDraft): ExtensionDraft {
  return { ...draft, groups: [...draft.groups, emptyGroup()] };
}

export async function downloadMizeRecipeFile(
  recipe: RecipeRecord,
  image?: ImageRecord,
): Promise<string> {
  const json = await packSingleRecipe(recipe, image);
  const filename = makeRecipeFilename(recipe.name);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
