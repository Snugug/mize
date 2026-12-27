/**
 * Draft snapshot, photo compression, snapshot hydration, and save/delete
 * persistence helpers for RecipeEditorController.
 */
import type { ImportedRecipeFields } from '$lib/import/schema';
import { compressAndHashImage } from '$lib/media/image';
import { parseYieldString } from '$lib/nlp';
import {
  cookbook,
  ensureImageUrl,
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
  RecipeSnapshot,
  RecipeVariant,
  SubRecipeRef,
  YieldSpec,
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

function formatYieldInput(spec: YieldSpec): string {
  return spec.max !== undefined
    ? `${spec.min}–${spec.max} ${spec.unit}`
    : `${spec.min} ${spec.unit}`;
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
    yieldInput: formatYieldInput(existing.yield),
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

export function fieldsFromSnapshot(
  snapshot: RecipeSnapshot,
  preserved: Pick<EditorStateFields, 'rating' | 'favorite'>,
): EditorStateFields {
  const plain = clonePlain(snapshot);
  return {
    name: plain.name,
    source: plain.source,
    yieldInput: formatYieldInput(plain.yield),
    difficulty: plain.difficulty,
    equipmentInput: plain.equipment.join(', '),
    imageHash: plain.imageHash,
    rating: preserved.rating,
    favorite: preserved.favorite,
    groups:
      plain.groups.length > 0 ? plain.groups : [createEmptyGroup()],
    variants: plain.variants ? plain.variants : [],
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
        ? clonePlain(draft.groups)
        : [createEmptyGroup()],
    variants: draft.variants ? clonePlain(draft.variants) : [],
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
        ? clonePlain(imported.groups)
        : [createEmptyGroup()],
    variants: imported.variants ? clonePlain(imported.variants) : [],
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

  const fallbackEmpty: RecipeGroup = {
    ...createEmptyGroup(),
    id: rawGroups[0]?.id ?? crypto.randomUUID(),
  };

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
    groups: survivingGroups.length > 0 ? survivingGroups : [fallbackEmpty],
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
  comment?: string,
): Promise<string> {
  await saveRecipe(record, comment ? { comment } : undefined);
  await clearDraft(draftRecipeId);
  return record.id;
}

export async function executeEditorSave(
  recipeId: string | undefined,
  fields: EditorStateFields,
  comment?: string,
): Promise<string | null> {
  try {
    const record = buildRecipeRecordForSave(recipeId, fields);
    return await commitRecipeSave(record, recipeId, comment);
  } catch {
    return null;
  }
}

export async function executeEditorDiscard(
  recipeId: string | undefined,
): Promise<EditorStateFields> {
  await clearDraft(recipeId);
  const existing = recipeId
    ? cookbook.recipes.find((r) => r.id === recipeId)
    : undefined;
  return fieldsFromRecipe(existing);
}

export async function resolveSnapshotFields(
  snapshot: RecipeSnapshot,
  preserved: Pick<EditorStateFields, 'rating' | 'favorite'>,
): Promise<EditorStateFields> {
  let verifiedImageHash: string | undefined;
  if (snapshot.imageHash) {
    try {
      if (await ensureImageUrl(snapshot.imageHash)) {
        verifiedImageHash = snapshot.imageHash;
      }
    } catch {
      verifiedImageHash = undefined;
    }
  }
  return fieldsFromSnapshot(
    { ...snapshot, imageHash: verifiedImageHash },
    preserved,
  );
}

export async function commitRecipeDelete(recipeId: string): Promise<void> {
  await clearDraft(recipeId);
  await removeRecipe(recipeId);
}
