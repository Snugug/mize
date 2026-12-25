<script lang="ts">
  /**
   * Wrapping variant bar for RecipeEditorView.
   * Uses VariantPicker (light tone) with trailing [tune] + [+ Variant] buttons
   * and Mize's native Dialog for adding/editing variants (strictly 0px layout shift).
   */
  import { tick } from 'svelte';
  import type { RecipeVariant } from '$lib/types';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import VariantPicker from '$components/recipe/VariantPicker.svelte';

  interface Props {
    baseName: string;
    variants: RecipeVariant[];
    activeVariantId: string | null;
    onSelect: (variantId: string | null) => void;
    onCreate: (name: string, equipmentInput?: string) => void;
    onRename: (variantId: string, name: string) => void;
    onEquipment: (variantId: string, equipmentInput: string) => void;
    onDelete: (variantId: string) => void;
  }

  const {
    baseName,
    variants,
    activeVariantId,
    onSelect,
    onCreate,
    onRename,
    onEquipment,
    onDelete,
  }: Props = $props();

  let addOpen = $state(false);
  let settingsOpen = $state(false);
  let newName = $state('');
  let newEquipment = $state('');
  let confirmingDelete = $state(false);
  let addNameEl = $state<HTMLInputElement | null>(null);

  const activeVariant = $derived(
    activeVariantId
      ? variants.find((v) => v.id === activeVariantId)
      : undefined,
  );

  const tabItems = $derived([
    { id: null, label: baseName.trim() || 'Original' },
    ...variants.map((v) => ({ id: v.id, label: v.name.trim() || 'Untitled' })),
  ]);

  async function openAddDialog(): Promise<void> {
    newName = '';
    newEquipment = '';
    addOpen = true;
    await tick();
    addNameEl?.focus();
  }

  function submitAdd(e: Event): void {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreate(trimmed, newEquipment);
    addOpen = false;
  }

  function openSettingsDialog(): void {
    if (!activeVariant) return;
    confirmingDelete = false;
    settingsOpen = true;
  }

  function handleDelete(): void {
    if (!activeVariant) return;
    onDelete(activeVariant.id);
    settingsOpen = false;
    confirmingDelete = false;
  }
</script>

<div class="variant-editor-bar">
  <VariantPicker
    items={tabItems}
    activeId={activeVariantId}
    ariaLabel="Recipe variants"
    tone="light"
    {onSelect}
  >
    {#snippet trailing()}
      <div class="bar-actions">
        <button
          type="button"
          class={['btn', 'btn-ghost', 'bar-icon-btn', !activeVariant && 'slot-hidden']}
          disabled={!activeVariant}
          tabindex={activeVariant ? 0 : -1}
          aria-label={activeVariant
            ? `Edit ${activeVariant.name} details`
            : 'Variant details'}
          title="Variant details"
          onclick={openSettingsDialog}
        >
          <Icon name="tune" size={18} />
        </button>

        <button
          type="button"
          class="btn bar-add-btn"
          aria-label="Add variant"
          title="Add variant"
          onclick={() => void openAddDialog()}
        >
          <Icon name="plus" size={16} />
          <span>Variant</span>
        </button>
      </div>
    {/snippet}
  </VariantPicker>
</div>

<!-- Native modal dialogs rendered outside any nested form -->
<Dialog open={addOpen} title="Add Variant" onClose={() => (addOpen = false)}>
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
        <button
          type="button"
          class="btn btn-ghost"
          onclick={() => (addOpen = false)}
        >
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

{#if activeVariant}
  <Dialog
    open={settingsOpen}
    title={activeVariant.name.trim() || 'Variant Details'}
    onClose={() => {
      settingsOpen = false;
      confirmingDelete = false;
    }}
  >
    {#snippet body()}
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
            value={(activeVariant.equipment ?? []).join(', ')}
            placeholder="Optional (e.g. Blender)"
            oninput={(e) =>
              onEquipment(
                activeVariant.id,
                (e.currentTarget as HTMLInputElement).value,
              )}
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
            onclick={() => (settingsOpen = false)}
          >
            Done
          </button>
        </div>
      </div>
    {/snippet}
  </Dialog>
{/if}

<style>
  .variant-editor-bar {
    padding-block-end: 0.55rem;
    border-block-end: 2px solid var(--border-strong);
    min-inline-size: 0;
  }

  .bar-actions {
    flex: none;
    margin-inline-start: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }

  .bar-icon-btn {
    min-inline-size: var(--vpick-h, 2.2rem);
    min-block-size: var(--vpick-h, 2.2rem);
    padding: 0;
  }

  .bar-add-btn {
    min-block-size: var(--vpick-h, 2.2rem);
    padding: 0.25rem 0.72rem;
    font-size: 0.88rem;
    line-height: 1;
  }

  .bar-add-btn span {
    display: inline-flex;
    align-items: center;
  }

  .slot-hidden {
    visibility: hidden;
  }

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
