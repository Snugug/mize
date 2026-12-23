<script lang="ts">
  import { onDestroy } from 'svelte';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import { RecipeEditorController } from '$lib/state/recipe-editor.svelte';
  import { navigate } from '$lib/state/router.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import GroupEditor from '$components/recipe/GroupEditor.svelte';
  import QuickPasteDialog from '$components/recipe/QuickPasteDialog.svelte';
  import RecipeMetaForm from '$components/recipe/RecipeMetaForm.svelte';

  interface Props {
    recipeId?: string;
  }

  const { recipeId }: Props = $props();

  const editor = new RecipeEditorController();
  let pasteOpen = $state(false);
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
    <div class="title-slot">
      <h1>{recipeId ? 'Edit Recipe' : 'New Recipe'}</h1>
      <span
        class={['draft-slot', !editor.hasActiveDraft && 'slot-hidden']}
        aria-hidden={!editor.hasActiveDraft}
      >
        Draft
      </span>
    </div>

    <div class="ed-actions">
      <button
        type="button"
        class={['btn', 'btn-ghost', 'btn-sm', !editor.hasActiveDraft && 'slot-hidden']}
        disabled={!editor.hasActiveDraft}
        tabindex={editor.hasActiveDraft ? 0 : -1}
        onclick={() => editor.discardDraft()}
      >
        Discard
      </button>

      <button type="button" class="btn btn-sm" onclick={() => (pasteOpen = true)}>
        <Icon name="paste" size={15} />
        <span>Quick Paste</span>
      </button>

      <button
        type="button"
        class="btn btn-ghost btn-sm"
        onclick={() => {
          editor.flush();
          navigate(recipeId ? `/recipe/${recipeId}` : '/');
        }}
      >
        Cancel
      </button>

      <button
        type="submit"
        class="btn btn-primary btn-sm"
        disabled={!editor.name.trim() || editor.saving}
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
      <Icon name="plus" size={16} />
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
  onImport={(draft) => editor.applyImport(draft)}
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

  .title-slot {
    display: flex;
    align-items: baseline;
    gap: 0.65rem;
  }

  .draft-slot {
    font-size: 0.78rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--accent);
  }

  .ed-actions {
    display: flex;
    flex-wrap: wrap;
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

  .slot-hidden {
    visibility: hidden;
    pointer-events: none;
  }

  .danger-slot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    min-inline-size: 13rem;
    gap: 0.35rem;
  }
</style>
