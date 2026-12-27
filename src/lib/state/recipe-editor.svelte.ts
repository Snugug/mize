/**
 * Stateful editor controller handling recipe form fields, step groups,
 * embedded variants, snapshot restore, and local draft auto-save.
 */
import type { ImportedRecipeFields } from '$lib/import/schema';
import { cookbook } from '$lib/state/cookbook.svelte';
import {
  createDraftAutosaver,
  draftKeyFor,
  loadDraft,
} from '$lib/state/drafts.svelte';
import {
  buildDraftSnapshot,
  commitRecipeDelete,
  compressAndSavePhoto,
  createEmptyGroup,
  executeEditorDiscard,
  executeEditorSave,
  fieldsFromDraft,
  fieldsFromImported,
  fieldsFromRecipe,
  hasEditorContent,
  resolveSnapshotFields,
  savePhotoRecord,
  type EditorStateFields,
} from '$lib/state/recipe-editor-io';
import * as vOps from '$lib/state/recipe-editor-variants';
import type {
  Difficulty,
  ImageRecord,
  RecipeDraftRecord,
  RecipeGroup,
  RecipeSnapshot,
  RecipeVariant,
  SubRecipeRef,
} from '$lib/types';

export const emptyGroup = createEmptyGroup;

export class RecipeEditorController {
  hydrated = $state(false);
  hasActiveDraft = $state(false);
  revision = $state(0);
  saving = $state(false);

  name = $state('');
  source = $state('');
  yieldInput = $state('4 servings');
  difficulty = $state<Difficulty>('medium');
  equipmentInput = $state('');
  imageHash = $state<string | undefined>(undefined);
  rating = $state(0);
  favorite = $state(false);
  groups = $state<RecipeGroup[]>([createEmptyGroup()]);
  variants = $state<RecipeVariant[]>([]);
  activeVariantId = $state<string | undefined>(undefined);

  private recipeId: string | undefined;
  private initializedKey = '';
  private lastInitialVariantId: string | undefined;
  private loadSeq = 0;
  private autosaver = createDraftAutosaver(() => this.snapshotDraft(), 300);

  private getFields(): EditorStateFields {
    return {
      name: this.name,
      source: this.source,
      yieldInput: this.yieldInput,
      difficulty: this.difficulty,
      equipmentInput: this.equipmentInput,
      imageHash: this.imageHash,
      rating: this.rating,
      favorite: this.favorite,
      groups: this.groups,
      variants: this.variants,
    };
  }

  private applyFields(
    fields: EditorStateFields,
    preferredVariantId?: string,
  ): void {
    this.name = fields.name;
    this.source = fields.source;
    this.yieldInput = fields.yieldInput;
    this.difficulty = fields.difficulty;
    this.equipmentInput = fields.equipmentInput;
    this.imageHash = fields.imageHash;
    this.rating = fields.rating;
    this.favorite = fields.favorite;
    this.groups = fields.groups;
    this.variants = fields.variants;
    this.activeVariantId = this.resolveValidVariantId(preferredVariantId);
    this.revision += 1;
  }

  private snapshotDraft(): RecipeDraftRecord | null {
    if (!this.hydrated || !this.hasActiveDraft) return null;
    return buildDraftSnapshot(this.recipeId, this.getFields());
  }

  markDirty(): void {
    if (!this.hydrated) return;
    this.hasActiveDraft = true;
    this.autosaver.schedule();
  }

  flush(): void {
    this.autosaver.flush();
  }

  private resolveValidVariantId(candidate?: string): string | undefined {
    if (!candidate) return undefined;
    return this.variants.some((v) => v.id === candidate)
      ? candidate
      : undefined;
  }

  load(recipeId?: string, initialVariantId?: string): void {
    const key = draftKeyFor(recipeId);
    if (key === this.initializedKey) {
      if (initialVariantId !== this.lastInitialVariantId) {
        this.lastInitialVariantId = initialVariantId;
        this.activeVariantId = this.resolveValidVariantId(initialVariantId);
      }
      return;
    }
    const existing = recipeId
      ? cookbook.recipes.find((r) => r.id === recipeId)
      : undefined;
    if (recipeId && !existing && !cookbook.ready) return;

    this.recipeId = recipeId;
    this.initializedKey = key;
    this.lastInitialVariantId = initialVariantId;
    const seq = ++this.loadSeq;
    this.hydrated = false;
    this.hasActiveDraft = false;
    this.applyFields(fieldsFromRecipe(existing), initialVariantId);

    void loadDraft(recipeId).then((draft) => {
      if (this.initializedKey !== key || this.loadSeq !== seq) return;
      if (draft) {
        this.applyFields(fieldsFromDraft(draft), initialVariantId);
        this.hasActiveDraft = true;
      }
      this.hydrated = true;
    });
  }

  hasContent(): boolean {
    return hasEditorContent(this.getFields());
  }

  applyImported(imported: ImportedRecipeFields): void {
    this.loadSeq += 1;
    this.hydrated = true;
    this.applyFields(
      fieldsFromImported(imported, {
        imageHash: this.imageHash,
        rating: this.rating,
        favorite: this.favorite,
      }),
      undefined,
    );
    this.markDirty();
  }

  async restoreSnapshot(snapshot: RecipeSnapshot): Promise<boolean> {
    this.autosaver.cancel();
    const seq = ++this.loadSeq;
    const fields = await resolveSnapshotFields(snapshot, {
      rating: this.rating,
      favorite: this.favorite,
    });
    if (this.loadSeq !== seq) return false;
    this.hydrated = true;
    this.applyFields(fields, this.activeVariantId);
    this.markDirty();
    return true;
  }

  async setPhotoFile(file: File): Promise<void> {
    const hash = await compressAndSavePhoto(file);
    if (!hash) return;
    this.imageHash = hash;
    this.markDirty();
  }

  async setPhotoRecord(image: ImageRecord): Promise<void> {
    this.imageHash = await savePhotoRecord(image);
    this.markDirty();
  }

  updateGroup(idx: number, next: RecipeGroup): void {
    this.groups = this.groups.map((g, i) => (i === idx ? next : g));
    this.markDirty();
  }

  moveGroup(from: number, to: number): void {
    if (to < 0 || to >= this.groups.length) return;
    const copy = [...this.groups];
    const [moved] = copy.splice(from, 1);
    copy.splice(to, 0, moved);
    this.groups = copy;
    this.markDirty();
  }

  removeGroup(idx: number): void {
    if (this.groups.length <= 1) return;
    const removed = this.groups[idx];
    if (removed) {
      this.variants = vOps.pruneVariantsForRemovedBaseGroup(
        this.variants,
        this.groups,
        removed.id,
      );
    }
    this.groups = this.groups.filter((_, i) => i !== idx);
    this.markDirty();
  }

  insertGroupAt(index: number, subRecipe?: SubRecipeRef): void {
    const clamped = Math.max(0, Math.min(index, this.groups.length));
    const copy = [...this.groups];
    copy.splice(clamped, 0, createEmptyGroup(subRecipe));
    this.groups = copy;
    this.markDirty();
  }

  addStep(subRecipe?: SubRecipeRef): void {
    if (this.activeVariantId) {
      this.insertVariantStep(
        this.activeVariantId,
        this.groups.at(-1)?.id ?? null,
        subRecipe,
      );
      return;
    }
    this.insertGroupAt(this.groups.length, subRecipe);
  }

  private mutateVariants(next: RecipeVariant[], bumpRevision = false): void {
    this.variants = next;
    if (bumpRevision) this.revision += 1;
    this.markDirty();
  }

  selectVariant(variantId?: string): void {
    this.activeVariantId = this.resolveValidVariantId(variantId);
  }

  createVariant(name: string, equipmentInput?: string): void {
    const created = vOps.createVariantRecord(name, equipmentInput);
    this.activeVariantId = created.id;
    this.mutateVariants([...this.variants, created]);
  }

  renameVariant(variantId: string, name: string): void {
    this.mutateVariants(vOps.renameVariantInList(this.variants, variantId, name));
  }

  setVariantEquipment(variantId: string, equipmentInput: string): void {
    this.mutateVariants(
      vOps.setVariantEquipmentInList(this.variants, variantId, equipmentInput),
    );
  }

  deleteVariant(variantId: string): void {
    if (this.activeVariantId === variantId) this.activeVariantId = undefined;
    this.mutateVariants(vOps.deleteVariantInList(this.variants, variantId));
  }

  customizeBaseStep(variantId: string, baseGroup: RecipeGroup): void {
    this.mutateVariants(
      vOps.customizeBaseStepInList(this.variants, variantId, baseGroup),
    );
  }

  updateVariantOverride(variantId: string, baseGroupId: string, next: RecipeGroup): void {
    this.mutateVariants(
      vOps.updateVariantOverrideInList(this.variants, variantId, baseGroupId, next),
    );
  }

  resetVariantOverride(variantId: string, baseGroupId: string): void {
    this.mutateVariants(
      vOps.resetVariantOverrideInList(this.variants, variantId, baseGroupId),
    );
  }

  skipBaseStep(variantId: string, baseGroupId: string): void {
    this.mutateVariants(
      vOps.skipBaseStepInList(this.variants, variantId, baseGroupId),
    );
  }

  restoreBaseStep(variantId: string, baseGroupId: string): void {
    this.mutateVariants(
      vOps.restoreBaseStepInList(this.variants, variantId, baseGroupId),
    );
  }

  insertVariantStep(variantId: string, afterGroupId: string | null, subRecipe?: SubRecipeRef): void {
    this.mutateVariants(
      vOps.insertVariantStepInList(this.variants, variantId, afterGroupId, createEmptyGroup(subRecipe)),
    );
  }

  updateInsertedStep(variantId: string, groupId: string, next: RecipeGroup): void {
    this.mutateVariants(vOps.updateInsertedStepInList(this.variants, variantId, groupId, next));
  }

  removeInsertedStep(variantId: string, groupId: string): void {
    this.mutateVariants(vOps.removeInsertedStepInList(this.variants, variantId, groupId));
  }

  async discardDraft(): Promise<void> {
    this.autosaver.cancel();
    const seq = ++this.loadSeq;
    this.hasActiveDraft = false;
    const fields = await executeEditorDiscard(this.recipeId);
    if (this.loadSeq !== seq) return;
    this.applyFields(fields, this.activeVariantId);
  }

  async commitSave(comment?: string): Promise<string | null> {
    if (!this.name.trim() || this.saving) return null;
    this.saving = true;
    this.autosaver.cancel();
    try {
      const id = await executeEditorSave(this.recipeId, this.getFields(), comment);
      if (id) this.hasActiveDraft = false;
      return id;
    } finally {
      this.saving = false;
    }
  }

  async deleteCurrent(): Promise<boolean> {
    if (!this.recipeId) return false;
    this.autosaver.cancel();
    this.loadSeq += 1;
    this.hasActiveDraft = false;
    await commitRecipeDelete(this.recipeId);
    return true;
  }
}
