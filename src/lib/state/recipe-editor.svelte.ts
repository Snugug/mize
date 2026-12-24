/**
 * Stateful editor controller handling recipe form fields, step groups, and local draft auto-save.
 */
import { compressAndHashImage } from '$lib/media/image';
import type { ImportedRecipeFields } from '$lib/import/schema';
import { parseYieldString } from '$lib/nlp';
import {
  cookbook,
  removeRecipe,
  saveImage,
  saveRecipe,
} from '$lib/state/cookbook.svelte';
import {
  clearDraft,
  createDraftAutosaver,
  draftKeyFor,
  loadDraft,
} from '$lib/state/drafts.svelte';
import type {
  Difficulty,
  ImageRecord,
  RecipeDraftRecord,
  RecipeGroup,
  RecipeRecord,
} from '$lib/types';

export function emptyGroup(): RecipeGroup {
  return {
    id: crypto.randomUUID(),
    ingredients: [],
    procedure: '',
    times: {},
  };
}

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
  groups = $state<RecipeGroup[]>([emptyGroup()]);

  private recipeId: string | undefined;
  private initializedKey = '';
  private loadSeq = 0;
  private autosaver = createDraftAutosaver(() => this.snapshotDraft(), 300);

  private snapshotDraft(): RecipeDraftRecord | null {
    if (!this.hydrated || !this.hasActiveDraft) return null;
    return {
      key: draftKeyFor(this.recipeId),
      ...(this.recipeId ? { recipeId: this.recipeId } : {}),
      updatedAt: Date.now(),
      name: this.name,
      source: this.source,
      yieldInput: this.yieldInput,
      difficulty: this.difficulty,
      equipmentInput: this.equipmentInput,
      ...(this.imageHash ? { imageHash: this.imageHash } : {}),
      rating: this.rating,
      favorite: this.favorite,
      groups: structuredClone($state.snapshot(this.groups)),
    };
  }

  markDirty(): void {
    if (!this.hydrated) return;
    this.hasActiveDraft = true;
    this.autosaver.schedule();
  }

  flush(): void {
    this.autosaver.flush();
  }

  private applyBase(existing?: RecipeRecord): void {
    if (existing) {
      this.name = existing.name;
      this.source = existing.source;
      this.yieldInput =
        existing.yield.max !== undefined
          ? `${existing.yield.min}–${existing.yield.max} ${existing.yield.unit}`
          : `${existing.yield.min} ${existing.yield.unit}`;
      this.difficulty = existing.difficulty;
      this.equipmentInput = existing.equipment.join(', ');
      this.imageHash = existing.imageHash;
      this.rating = existing.rating;
      this.favorite = existing.favorite;
      this.groups =
        existing.groups.length > 0
          ? structuredClone($state.snapshot(existing.groups))
          : [emptyGroup()];
    } else {
      this.name = '';
      this.source = '';
      this.yieldInput = '4 servings';
      this.difficulty = 'medium';
      this.equipmentInput = '';
      this.imageHash = undefined;
      this.rating = 0;
      this.favorite = false;
      this.groups = [emptyGroup()];
    }
    this.revision += 1;
  }

  private applyDraft(draft: RecipeDraftRecord): void {
    this.name = draft.name;
    this.source = draft.source;
    this.yieldInput = draft.yieldInput;
    this.difficulty = draft.difficulty;
    this.equipmentInput = draft.equipmentInput;
    this.imageHash = draft.imageHash;
    this.rating = draft.rating;
    this.favorite = draft.favorite;
    this.groups =
      draft.groups.length > 0 ? structuredClone(draft.groups) : [emptyGroup()];
    this.revision += 1;
  }

  load(recipeId?: string): void {
    const key = draftKeyFor(recipeId);
    if (key === this.initializedKey) return;
    const existing = recipeId
      ? cookbook.recipes.find((r) => r.id === recipeId)
      : undefined;
    if (recipeId && !existing && !cookbook.ready) return;

    this.recipeId = recipeId;
    this.initializedKey = key;
    const seq = ++this.loadSeq;
    this.hydrated = false;
    this.hasActiveDraft = false;
    this.applyBase(existing);

    void loadDraft(recipeId).then((draft) => {
      if (this.initializedKey !== key || this.loadSeq !== seq) return;
      if (draft) {
        this.applyDraft(draft);
        this.hasActiveDraft = true;
      }
      this.hydrated = true;
    });
  }

  /**
   * True when any text/group field that Import replaces currently holds user content.
   * Excludes `imageHash` because `applyImported` preserves an existing dish photo.
   */
  hasContent(): boolean {
    if (
      this.name.trim() ||
      this.source.trim() ||
      this.equipmentInput.trim() ||
      (this.yieldInput.trim() && this.yieldInput.trim() !== '4 servings') ||
      this.difficulty !== 'medium'
    ) {
      return true;
    }
    return this.groups.some(
      (g) =>
        Boolean(g.title?.trim()) ||
        g.ingredients.length > 0 ||
        g.procedure.trim().length > 0,
    );
  }

  /**
   * Hydrate the editor with an imported recipe as an unsaved draft (preserving existing photo).
   */
  applyImported(imported: ImportedRecipeFields): void {
    this.loadSeq += 1;
    this.hydrated = true;
    this.name = imported.name;
    this.source = imported.source;
    this.yieldInput = imported.yieldInput;
    this.difficulty = imported.difficulty;
    this.equipmentInput = imported.equipmentInput;
    this.groups =
      imported.groups.length > 0
        ? structuredClone(imported.groups)
        : [emptyGroup()];
    this.revision += 1;
    this.markDirty();
  }

  async setPhotoFile(file: File): Promise<void> {
    try {
      const img = await compressAndHashImage(file);
      await saveImage(img);
      this.imageHash = img.hash;
      this.markDirty();
    } catch {
      // Ignore unreadable image files
    }
  }

  async setPhotoRecord(image: ImageRecord): Promise<void> {
    await saveImage(image);
    this.imageHash = image.hash;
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
    this.groups = this.groups.filter((_, i) => i !== idx);
    this.markDirty();
  }

  addStep(): void {
    this.groups = [...this.groups, emptyGroup()];
    this.markDirty();
  }

  async discardDraft(): Promise<void> {
    this.autosaver.cancel();
    this.hasActiveDraft = false;
    await clearDraft(this.recipeId);
    const existing = this.recipeId
      ? cookbook.recipes.find((r) => r.id === this.recipeId)
      : undefined;
    this.applyBase(existing);
  }

  async commitSave(): Promise<string | null> {
    if (!this.name.trim() || this.saving) return null;
    this.saving = true;
    this.autosaver.cancel();
    try {
      const id = this.recipeId ?? crypto.randomUUID();
      const record: RecipeRecord = {
        id,
        updatedAt: Date.now(),
        name: this.name.trim(),
        source: this.source.trim(),
        yield: parseYieldString(this.yieldInput),
        difficulty: this.difficulty,
        equipment: this.equipmentInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        ...(this.imageHash ? { imageHash: this.imageHash } : {}),
        rating: this.rating,
        favorite: this.favorite,
        groups: this.groups.filter(
          (g) => g.ingredients.length > 0 || g.procedure.trim().length > 0,
        ),
      };
      if (record.groups.length === 0) record.groups = [emptyGroup()];
      await saveRecipe(record);
      this.hasActiveDraft = false;
      await clearDraft(this.recipeId);
      return id;
    } catch {
      return null;
    } finally {
      this.saving = false;
    }
  }

  async deleteCurrent(): Promise<boolean> {
    if (!this.recipeId) return false;
    this.autosaver.cancel();
    this.hasActiveDraft = false;
    await clearDraft(this.recipeId);
    await removeRecipe(this.recipeId);
    return true;
  }
}
