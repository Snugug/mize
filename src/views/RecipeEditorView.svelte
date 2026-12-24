<script lang="ts">
  import { onDestroy } from 'svelte';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import { RecipeEditorController } from '$lib/state/recipe-editor.svelte';
  import { navigate } from '$lib/state/router.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import GroupEditor from '$components/recipe/GroupEditor.svelte';
  import RecipeMetaForm from '$components/recipe/RecipeMetaForm.svelte';

  interface Props {
    recipeId?: string;
  }

  const { recipeId }: Props = $props();

  const editor = new RecipeEditorController();
  let confirmingDelete = $state(false);

  $effect(() => {
    void cookbook.ready;
    editor.load(recipeId);
  });

  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') editor.flush();
  };
  const onPageHide = (): void => editor.flush();

  if (typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
  }

  onDestroy(() => {
    editor.flush();
    if (typeof window !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    }
  });

  const previewUrl = $derived(
    editor.imageHash ? cookbook.imageUrls[editor.imageHash] : undefined,
  );

  const headingText = $derived(
    editor.name.trim() || (recipeId ? 'Edit Recipe' : 'New Recipe'),
  );

  const canSave = $derived(
    Boolean(editor.name.trim()) &&
      !editor.saving &&
      (editor.hasActiveDraft || !recipeId),
  );

  async function handleExit(): Promise<void> {
    if (editor.hasActiveDraft) {
      await editor.discardDraft();
    }
    navigate(recipeId ? `/recipe/${recipeId}` : '/');
  }

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const id = await editor.commitSave();
    if (id) navigate(`/recipe/${id}`);
  }

  async function handleDelete(): Promise<void> {
    if (await editor.deleteCurrent()) {
      navigate('/');
    }
  }
</script>

<form class="editor" onsubmit={handleSubmit}>
  <header class="ed-head">
    <h1 class="ed-title">{headingText}</h1>

    <div class="ed-actions">
      <button
        type="button"
        class={['btn', 'btn-sm', editor.hasActiveDraft ? 'btn-discard' : 'btn-ghost']}
        onclick={handleExit}
      >
        {#if editor.hasActiveDraft}
          {recipeId ? 'Discard Changes' : 'Discard Draft'}
        {:else}
          Cancel
        {/if}
      </button>

      <button
        type="submit"
        class="btn btn-primary btn-sm"
        disabled={!canSave}
      >
        Save
      </button>
    </div>
  </header>

  <RecipeMetaForm
    name={editor.name}
    source={editor.source}
    yieldInput={editor.yieldInput}
    difficulty={editor.difficulty}
    equipmentInput={editor.equipmentInput}
    {previewUrl}
    onName={(v) => {
      editor.name = v;
      editor.markDirty();
    }}
    onSource={(v) => {
      editor.source = v;
      editor.markDirty();
    }}
    onYield={(v) => {
      editor.yieldInput = v;
      editor.markDirty();
    }}
    onDifficulty={(v) => {
      editor.difficulty = v;
      editor.markDirty();
    }}
    onEquipment={(v) => {
      editor.equipmentInput = v;
      editor.markDirty();
    }}
    onPhotoFile={(file) => editor.setPhotoFile(file)}
    onRemovePhoto={() => {
      editor.imageHash = undefined;
      editor.markDirty();
    }}
  />

  {#key editor.revision}
    <div class="groups-stack">
      {#each editor.groups as group, idx (group.id)}
        <GroupEditor
          {group}
          index={idx}
          total={editor.groups.length}
          onChange={(next) => editor.updateGroup(idx, next)}
          onMoveUp={() => editor.moveGroup(idx, idx - 1)}
          onMoveDown={() => editor.moveGroup(idx, idx + 1)}
          onRemove={() => editor.removeGroup(idx)}
        />
      {/each}
    </div>
  {/key}

  <div class="bottom-bar">
    <button type="button" class="btn" onclick={() => editor.addStep()}>
      <Icon name="plus" size={18} />
      <span>Add Step</span>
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
            class="btn btn-discard btn-sm"
            onclick={() => (confirmingDelete = true)}
          >
            <Icon name="trash" size={16} />
            <span>Delete</span>
          </button>
        {/if}
      </div>
    {/if}
  </div>
</form>

<style>
  .editor {
    --ctrl-h: 2.5rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
  }

  @media (max-width: 719px), (hover: none) and (pointer: coarse) {
    .editor {
      --ctrl-h: 2.75rem;
    }
  }

  .ed-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 0.65rem var(--space-4);
    padding-block-end: var(--space-3);
    border-block-end: 2px solid var(--border-strong);
    min-inline-size: 0;
  }

  .ed-title {
    flex: 1 1 16rem;
    min-inline-size: 0;
    font-size: clamp(1.55rem, 3vw, 2.25rem);
    overflow-wrap: anywhere;
  }

  .ed-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    margin-inline-start: auto;
    min-inline-size: 13.5rem;
    gap: 0.45rem;
    flex-shrink: 0;
  }

  .btn-discard {
    background: transparent;
    border-color: transparent;
    color: var(--danger);
  }

  .btn-discard:hover:not(:disabled) {
    background: var(--surface-bright);
    border-color: var(--danger);
    color: var(--danger);
  }

  .groups-stack {
    display: grid;
    gap: var(--space-4);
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
    justify-content: flex-end;
    min-inline-size: 13rem;
    gap: 0.35rem;
  }
</style>
