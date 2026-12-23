<script lang="ts">
  import { compressAndHashImage } from '$lib/media/image';
  import { parseYieldString } from '$lib/nlp';
  import {
    cookbook,
    notify,
    removeRecipe,
    saveImage,
    saveRecipe,
  } from '$lib/state/cookbook.svelte';
  import { navigate } from '$lib/state/router.svelte';
  import type {
    Difficulty,
    ImportedRecipeDraft,
    RecipeGroup,
    RecipeRecord,
  } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import GroupEditor from '$components/recipe/GroupEditor.svelte';
  import QuickPasteDialog from '$components/recipe/QuickPasteDialog.svelte';
  import RecipeMetaForm from '$components/recipe/RecipeMetaForm.svelte';

  interface Props {
    recipeId?: string;
  }

  const { recipeId }: Props = $props();

  function emptyGroup(): RecipeGroup {
    return {
      id: crypto.randomUUID(),
      ingredients: [],
      procedure: '',
      times: {},
    };
  }

  let initializedKey = '';
  let name = $state('');
  let source = $state('');
  let yieldInput = $state('4 servings');
  let difficulty = $state<Difficulty>('medium');
  let equipmentInput = $state('');
  let imageHash = $state<string | undefined>(undefined);
  let rating = $state(0);
  let favorite = $state(false);
  let groups = $state<RecipeGroup[]>([emptyGroup()]);
  let pasteOpen = $state(false);
  let saving = $state(false);
  let confirmingDelete = $state(false);

  $effect(() => {
    const key = recipeId ?? '__new__';
    if (key === initializedKey) return;
    if (recipeId) {
      const existing = cookbook.recipes.find((r) => r.id === recipeId);
      if (!existing) return;
      initializedKey = key;
      name = existing.name;
      source = existing.source;
      yieldInput =
        existing.yield.max !== undefined
          ? `${existing.yield.min}–${existing.yield.max} ${existing.yield.unit}`
          : `${existing.yield.min} ${existing.yield.unit}`;
      difficulty = existing.difficulty;
      equipmentInput = existing.equipment.join(', ');
      imageHash = existing.imageHash;
      rating = existing.rating;
      favorite = existing.favorite;
      groups =
        existing.groups.length > 0
          ? structuredClone($state.snapshot(existing.groups))
          : [emptyGroup()];
    } else {
      initializedKey = key;
      name = '';
      source = '';
      yieldInput = '4 servings';
      difficulty = 'medium';
      equipmentInput = '';
      imageHash = undefined;
      rating = 0;
      favorite = false;
      groups = [emptyGroup()];
    }
  });

  const previewUrl = $derived(
    imageHash ? cookbook.imageUrls[imageHash] : undefined,
  );

  async function handlePhotoFile(file: File): Promise<void> {
    try {
      const img = await compressAndHashImage(file);
      await saveImage(img);
      imageHash = img.hash;
    } catch {
      notify('Could not process photo.', 'error');
    }
  }

  function applyDraft(draft: ImportedRecipeDraft): void {
    if (draft.name) name = draft.name;
    if (draft.source) source = draft.source;
    yieldInput =
      draft.yield.max !== undefined
        ? `${draft.yield.min}–${draft.yield.max} ${draft.yield.unit}`
        : `${draft.yield.min} ${draft.yield.unit}`;
    if (draft.equipment.length > 0) equipmentInput = draft.equipment.join(', ');
    if (draft.groups.length > 0) groups = draft.groups;
    notify('Parsed into editor');
  }

  function updateGroup(idx: number, next: RecipeGroup): void {
    groups = groups.map((g, i) => (i === idx ? next : g));
  }

  function moveGroup(from: number, to: number): void {
    if (to < 0 || to >= groups.length) return;
    const copy = [...groups];
    const [moved] = copy.splice(from, 1);
    copy.splice(to, 0, moved);
    groups = copy;
  }

  function removeGroup(idx: number): void {
    if (groups.length <= 1) return;
    groups = groups.filter((_, i) => i !== idx);
  }

  async function handleSave(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!name.trim() || saving) return;
    saving = true;
    try {
      const id = recipeId ?? crypto.randomUUID();
      const record: RecipeRecord = {
        id,
        updatedAt: Date.now(),
        name: name.trim(),
        source: source.trim(),
        yield: parseYieldString(yieldInput),
        difficulty,
        equipment: equipmentInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        ...(imageHash ? { imageHash } : {}),
        rating,
        favorite,
        groups: groups.filter(
          (g) => g.ingredients.length > 0 || g.procedure.trim().length > 0,
        ),
      };
      if (record.groups.length === 0) record.groups = [emptyGroup()];
      await saveRecipe(record);
      notify('Recipe saved');
      navigate(`/recipe/${id}`);
    } catch {
      notify('Could not save recipe.', 'error');
    } finally {
      saving = false;
    }
  }

  async function handleDelete(): Promise<void> {
    if (!recipeId) return;
    await removeRecipe(recipeId);
    notify('Recipe deleted');
    navigate('/');
  }
</script>

<form class="editor" onsubmit={handleSave}>
  <header class="ed-head">
    <h1>{recipeId ? 'Edit Recipe' : 'New Recipe'}</h1>

    <div class="ed-actions">
      <button type="button" class="btn btn-sm" onclick={() => (pasteOpen = true)}>
        <Icon name="paste" size={15} />
        <span>Quick Paste</span>
      </button>

      <button
        type="button"
        class="btn btn-ghost btn-sm"
        onclick={() => navigate(recipeId ? `/recipe/${recipeId}` : '/')}
      >
        Cancel
      </button>

      <button
        type="submit"
        class="btn btn-primary btn-sm"
        disabled={!name.trim() || saving}
      >
        Save
      </button>
    </div>
  </header>

  <RecipeMetaForm
    {name}
    {source}
    {yieldInput}
    {difficulty}
    {equipmentInput}
    {previewUrl}
    onName={(v) => (name = v)}
    onSource={(v) => (source = v)}
    onYield={(v) => (yieldInput = v)}
    onDifficulty={(v) => (difficulty = v)}
    onEquipment={(v) => (equipmentInput = v)}
    onPhotoFile={handlePhotoFile}
    onRemovePhoto={() => (imageHash = undefined)}
  />

  <div class="groups-stack">
    {#each groups as group, idx (group.id)}
      <GroupEditor
        {group}
        index={idx}
        total={groups.length}
        onChange={(next) => updateGroup(idx, next)}
        onMoveUp={() => moveGroup(idx, idx - 1)}
        onMoveDown={() => moveGroup(idx, idx + 1)}
        onRemove={() => removeGroup(idx)}
      />
    {/each}
  </div>

  <div class="bottom-bar">
    <button
      type="button"
      class="btn"
      onclick={() => (groups = [...groups, emptyGroup()])}
    >
      <Icon name="plus" size={16} />
      <span>Add Step Group</span>
    </button>

    {#if recipeId}
      <div class="danger-slot">
        {#if confirmingDelete}
          <button type="button" class="btn btn-danger btn-sm" onclick={handleDelete}>
            Confirm Delete
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onclick={() => (confirmingDelete = false)}
          >
            Keep
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onclick={() => (confirmingDelete = true)}
          >
            <Icon name="trash" size={15} />
            <span>Delete</span>
          </button>
        {/if}
      </div>
    {/if}
  </div>
</form>

<QuickPasteDialog
  open={pasteOpen}
  onClose={() => (pasteOpen = false)}
  onImport={applyDraft}
/>

<style>
  .editor {
    display: grid;
    gap: var(--space-4);
  }

  .ed-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .ed-actions {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }

  .groups-stack {
    display: grid;
    gap: var(--space-3);
  }

  .bottom-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .danger-slot {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
</style>
