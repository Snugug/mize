<script lang="ts">
  /**
   * Native modal dialogs for creating and editing recipe variants.
   * Rendered outside <form class="editor"> in RecipeEditorView so Enter in dialog
   * inputs never submits the outer recipe form and modal close restores focus cleanly.
   */
  import { tick } from 'svelte';
  import type { RecipeVariant } from '$lib/types';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    addOpen: boolean;
    settingsOpen: boolean;
    activeVariant?: RecipeVariant;
    onCloseAdd: () => void;
    onCloseSettings: () => void;
    onCreate: (name: string, equipmentInput?: string) => void;
    onRename: (variantId: string, name: string) => void;
    onEquipment: (variantId: string, equipmentInput: string) => void;
    onDelete: (variantId: string) => void;
  }

  const {
    addOpen,
    settingsOpen,
    activeVariant,
    onCloseAdd,
    onCloseSettings,
    onCreate,
    onRename,
    onEquipment,
    onDelete,
  }: Props = $props();

  let newName = $state('');
  let newEquipment = $state('');
  let editEquipment = $state('');
  let confirmingDelete = $state(false);
  let addNameEl = $state<HTMLInputElement | null>(null);
  let lastSettingsVariantId = '';
  let wasAddOpen = false;
  let wasSettingsOpen = false;

  $effect(() => {
    if (addOpen && !wasAddOpen) {
      newName = '';
      newEquipment = '';
      void tick().then(() => addNameEl?.focus());
    }
    wasAddOpen = addOpen;
  });

  $effect(() => {
    const vid = activeVariant?.id ?? '';
    if (settingsOpen && (!wasSettingsOpen || vid !== lastSettingsVariantId)) {
      editEquipment = (activeVariant?.equipment ?? []).join(', ');
      confirmingDelete = false;
      lastSettingsVariantId = vid;
    }
    if (!settingsOpen) {
      confirmingDelete = false;
    }
    wasSettingsOpen = settingsOpen;
  });

  function submitAdd(e: Event): void {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreate(trimmed, newEquipment);
    onCloseAdd();
  }

  function handleSettingsEnter(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      onCloseSettings();
    }
  }

  function handleDelete(): void {
    if (!activeVariant) return;
    const vid = activeVariant.id;
    confirmingDelete = false;
    onCloseSettings();
    void tick().then(() => onDelete(vid));
  }
</script>

<Dialog open={addOpen} title="Add Variant" onClose={onCloseAdd}>
  {#snippet body()}
    <div class="dlg-fields">
      <div class="dlg-field">
        <label class="dlg-label" for="new-variant-name">Variant Name</label>
        <input
          bind:this={addNameEl}
          id="new-variant-name"
          type="text"
          class="field"
          placeholder="e.g. Coffee, Strawberry, Mint Chip"
          bind:value={newName}
          onkeydown={(e) => {
            if (e.key === 'Enter') submitAdd(e);
          }}
        />
      </div>

      <div class="dlg-field">
        <label class="dlg-label" for="new-variant-equip">Extra Equipment</label>
        <input
          id="new-variant-equip"
          type="text"
          class="field"
          placeholder="Optional (e.g. Blender)"
          bind:value={newEquipment}
          onkeydown={(e) => {
            if (e.key === 'Enter') submitAdd(e);
          }}
        />
      </div>

      <div class="dlg-actions">
        <button type="button" class="btn btn-ghost" onclick={onCloseAdd}>
          Cancel
        </button>
        <button
          type="button"
          class="btn btn-primary"
          disabled={!newName.trim()}
          onclick={submitAdd}
        >
          Add Variant
        </button>
      </div>
    </div>
  {/snippet}
</Dialog>

<Dialog
  open={settingsOpen && Boolean(activeVariant)}
  title={activeVariant?.name.trim() || 'Variant Details'}
  onClose={() => {
    confirmingDelete = false;
    onCloseSettings();
  }}
>
  {#snippet body()}
    {#if activeVariant}
      <div class="dlg-fields">
        <div class="dlg-field">
          <label class="dlg-label" for="edit-variant-name">Variant Name</label>
          <input
            id="edit-variant-name"
            type="text"
            class="field"
            value={activeVariant.name}
            oninput={(e) =>
              onRename(
                activeVariant.id,
                (e.currentTarget as HTMLInputElement).value,
              )}
            onkeydown={handleSettingsEnter}
          />
        </div>

        <div class="dlg-field">
          <label class="dlg-label" for="edit-variant-equip">
            Extra Equipment
          </label>
          <input
            id="edit-variant-equip"
            type="text"
            class="field"
            bind:value={editEquipment}
            placeholder="Optional (e.g. Blender)"
            oninput={() => onEquipment(activeVariant.id, editEquipment)}
            onkeydown={handleSettingsEnter}
          />
        </div>

        <div class="dlg-actions dlg-actions-split">
          <div class="dlg-danger-slot">
            {#if confirmingDelete}
              <button
                type="button"
                class="btn btn-danger btn-sm"
                onclick={handleDelete}
              >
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
                class="btn btn-ghost btn-sm dlg-del-btn"
                onclick={() => (confirmingDelete = true)}
              >
                <Icon name="trash" size={16} />
                <span>Delete</span>
              </button>
            {/if}
          </div>

          <button
            type="button"
            class="btn btn-primary"
            onclick={onCloseSettings}
          >
            Done
          </button>
        </div>
      </div>
    {/if}
  {/snippet}
</Dialog>

<style>
  .dlg-fields {
    display: grid;
    gap: var(--space-4);
  }

  .dlg-field {
    display: grid;
    gap: 0.35rem;
  }

  .dlg-label {
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--ink-muted);
  }

  .dlg-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.5rem;
    padding-block-start: var(--space-2);
  }

  .dlg-actions-split {
    justify-content: space-between;
  }

  .dlg-danger-slot {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    min-inline-size: 11.5rem;
  }

  .dlg-del-btn {
    color: var(--danger);
  }

  .dlg-del-btn:hover {
    border-color: var(--danger);
    color: var(--danger);
  }
</style>
