/**
 * Draft snapshot, photo compression, and save/delete persistence helpers for RecipeEditorController.
 */
import { compressAndHashImage } from '$lib/media/image';
import type { ImportedRecipeFields } from '$lib/import/schema';
import { parseYieldString } from '$lib/nlp';
import {
  removeRecipe,
  saveImage,
  saveRecipe,
} from '$lib/state/cookbook.svelte';
import { clearDraft, draftKeyFor } from '$lib/state/drafts.svelte';
import {
  normalizeVariantsForSave,
  parseEquipmentList,
} from '$lib/state/recipe-editor-variants';
import type {
  Difficulty,
  ImageRecord,
  RecipeDraftRecord,
  RecipeGroup,
  RecipeRecord,
  RecipeVariant,
  SubRecipeRef,
} from '$lib/types';

export interface EditorStateFields {
  name: string;
  source: string;
  yieldInput: string;
  difficulty: Difficulty;
  equipmentInput: string;
  imageHash?: string;
  rating: number;
  favorite: boolean;
  groups: RecipeGroup[];
  variants: RecipeVariant[];
}

function clonePlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createEmptyGroup(subRecipe?: SubRecipeRef): RecipeGroup {
  return {
    id: crypto.randomUUID(),
    ingredients: [],
    procedure: '',
    times: {},
    ...(subRecipe ? { subRecipe } : {}),
  };
}

export function fieldsFromRecipe(existing?: RecipeRecord): EditorStateFields {
  if (!existing) {
    return {
      name: '',
      source: '',
      yieldInput: '4 servings',
      difficulty: 'medium',
      equipmentInput: '',
      imageHash: undefined,
      rating: 0,
      favorite: false,
      groups: [createEmptyGroup()],
      variants: [],
    };
  }
  return {
    name: existing.name,
    source: existing.source,
    yieldInput:
      existing.yield.max !== undefined
        ? `${existing.yield.min}–${existing.yield.max} ${existing.yield.unit}`
        : `${existing.yield.min} ${existing.yield.unit}`,
    difficulty: existing.difficulty,
    equipmentInput: existing.equipment.join(', '),
    imageHash: existing.imageHash,
    rating: existing.rating,
    favorite: existing.favorite,
    groups:
      existing.groups.length > 0
        ? clonePlain(existing.groups)
        : [createEmptyGroup()],
    variants: existing.variants ? clonePlain(existing.variants) : [],
  };
}

export function fieldsFromDraft(draft: RecipeDraftRecord): EditorStateFields {
  return {
    name: draft.name,
    source: draft.source,
    yieldInput: draft.yieldInput,
    difficulty: draft.difficulty,
    equipmentInput: draft.equipmentInput,
    imageHash: draft.imageHash,
    rating: draft.rating,
    favorite: draft.favorite,
    groups:
      draft.groups.length > 0
        ? structuredClone(draft.groups)
        : [createEmptyGroup()],
    variants: draft.variants ? structuredClone(draft.variants) : [],
  };
}

export function hasEditorContent(fields: EditorStateFields): boolean {
  if (
    fields.name.trim() ||
    fields.source.trim() ||
    fields.equipmentInput.trim() ||
    (fields.yieldInput.trim() && fields.yieldInput.trim() !== '4 servings') ||
    fields.difficulty !== 'medium' ||
    fields.variants.length > 0
  ) {
    return true;
  }
  return fields.groups.some(
    (g) =>
      Boolean(g.subRecipe) ||
      Boolean(g.title?.trim()) ||
      g.ingredients.length > 0 ||
      g.procedure.trim().length > 0,
  );
}

export function fieldsFromImported(
  imported: ImportedRecipeFields,
  preserved: Pick<EditorStateFields, 'imageHash' | 'rating' | 'favorite'>,
): EditorStateFields {
  return {
    name: imported.name,
    source: imported.source,
    yieldInput: imported.yieldInput,
    difficulty: imported.difficulty,
    equipmentInput: imported.equipmentInput,
    imageHash: preserved.imageHash,
    rating: preserved.rating,
    favorite: preserved.favorite,
    groups:
      imported.groups.length > 0
        ? structuredClone(imported.groups)
        : [createEmptyGroup()],
    variants: imported.variants ? structuredClone(imported.variants) : [],
  };
}

export function buildDraftSnapshot(
  recipeId: string | undefined,
  fields: EditorStateFields,
): RecipeDraftRecord {
  const variants = clonePlain(fields.variants);
  return {
    key: draftKeyFor(recipeId),
    ...(recipeId ? { recipeId } : {}),
    updatedAt: Date.now(),
    name: fields.name,
    source: fields.source,
    yieldInput: fields.yieldInput,
    difficulty: fields.difficulty,
    equipmentInput: fields.equipmentInput,
    ...(fields.imageHash ? { imageHash: fields.imageHash } : {}),
    rating: fields.rating,
    favorite: fields.favorite,
    groups: clonePlain(fields.groups),
    ...(variants.length > 0 ? { variants } : {}),
  };
}

export function buildRecipeRecordForSave(
  recipeId: string | undefined,
  fields: EditorStateFields,
): RecipeRecord {
  const rawGroups = clonePlain(fields.groups);
  const rawVariants = clonePlain(fields.variants);
  const survivingGroups = rawGroups.filter(
    (g) =>
      Boolean(g.subRecipe) ||
      g.ingredients.length > 0 ||
      g.procedure.trim().length > 0,
  );
  const normalizedVariants = normalizeVariantsForSave(
    rawVariants,
    rawGroups,
    survivingGroups,
  );

  const record: RecipeRecord = {
    id: recipeId ?? crypto.randomUUID(),
    updatedAt: Date.now(),
    name: fields.name.trim(),
    source: fields.source.trim(),
    yield: parseYieldString(fields.yieldInput),
    difficulty: fields.difficulty,
    equipment: parseEquipmentList(fields.equipmentInput),
    ...(fields.imageHash ? { imageHash: fields.imageHash } : {}),
    rating: fields.rating,
    favorite: fields.favorite,
    groups: survivingGroups.length > 0 ? survivingGroups : [createEmptyGroup()],
  };
  if (normalizedVariants.length > 0) {
    record.variants = normalizedVariants;
  }
  return record;
}

export async function compressAndSavePhoto(
  file: File,
): Promise<string | undefined> {
  try {
    const img = await compressAndHashImage(file);
    await saveImage(img);
    return img.hash;
  } catch {
    return undefined;
  }
}

export async function savePhotoRecord(image: ImageRecord): Promise<string> {
  await saveImage(image);
  return image.hash;
}

export async function commitRecipeSave(
  record: RecipeRecord,
  draftRecipeId: string | undefined,
): Promise<string> {
  await saveRecipe(record);
  await clearDraft(draftRecipeId);
  return record.id;
}

export async function commitRecipeDelete(recipeId: string): Promise<void> {
  await clearDraft(recipeId);
  await removeRecipe(recipeId);
}
