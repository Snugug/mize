<script lang="ts">
  /**
   * Dedicated Scan pane: living 2-column Recipe pages grid alongside an optional Dish photo slot.
   */
  import { onMount } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import { MAX_IMPORT_IMAGES, type PhotoPreview } from '$lib/import/input';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';
  import ImportDishSlot from './ImportDishSlot.svelte';

  interface Props {
    pages: PhotoPreview[];
    dishPhoto: PhotoPreview | null;
    busy: boolean;
    focusOnMount?: boolean;
    onAddPages: (files: FileList | File[]) => void;
    onRemovePage: (id: string) => void;
    onSetDishPhoto: (file: File) => void;
    onClearDishPhoto: () => void;
  }

  const {
    pages,
    dishPhoto,
    busy,
    focusOnMount = false,
    onAddPages,
    onRemovePage,
    onSetDishPhoto,
    onClearDishPhoto,
  }: Props = $props();

  let dragging = $state(false);
  let splitEl = $state<HTMLDivElement | undefined>(undefined);
  let addInputEl = $state<HTMLInputElement | undefined>(undefined);

  onMount(() => {
    if (!focusOnMount) return;
    const target =
      addInputEl ??
      splitEl?.querySelector<HTMLElement>('.tile-remove, input[type="file"]');
    if (target) {
      target.focus();
      suppressPointerFocusIfNeeded(target);
    }
  });

  function handleFileChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      onAddPages(input.files);
    }
    input.value = '';
  }

  function handleDragOver(e: DragEvent): void {
    e.preventDefault();
    if (!busy) dragging = true;
  }

  function handleDrop(e: DragEvent): void {
    e.preventDefault();
    dragging = false;
    if (!busy && e.dataTransfer?.files.length) {
      onAddPages(e.dataTransfer.files);
    }
  }
</script>

<div bind:this={splitEl} class="roles-split">
  <div class="pages-col">
    <span class="col-label">
      Recipe pages <span class="col-count">({pages.length}/{MAX_IMPORT_IMAGES})</span>
    </span>

    <div
      class={['pages-grid', pages.length === 0 && 'is-empty']}
      role="group"
      aria-label="Recipe pages"
    >
      {#each pages as page (page.id)}
        <div class="page-tile">
          <img src={page.url} alt={page.file.name || 'Recipe page'} />
          <button
            type="button"
            class="tile-remove"
            aria-label={`Remove ${page.file.name || 'page'}`}
            title="Remove page"
            disabled={busy}
            onclick={() => onRemovePage(page.id)}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      {/each}

      {#if pages.length < MAX_IMPORT_IMAGES}
        <label
          class={['add-tile', dragging && 'is-dragging', busy && 'is-disabled']}
          ondragover={handleDragOver}
          ondragleave={() => (dragging = false)}
          ondrop={handleDrop}
        >
          <Icon name="photo-add" size={20} />
          <span>{pages.length === 0 ? 'Add pages' : 'Add'}</span>
          <input
            bind:this={addInputEl}
            type="file"
            accept="image/*"
            multiple
            class="sr-only"
            disabled={busy}
            onchange={handleFileChange}
          />
        </label>
      {/if}
    </div>
  </div>

  <ImportDishSlot
    photo={dishPhoto}
    {busy}
    onSelect={onSetDishPhoto}
    onClear={onClearDishPhoto}
  />
</div>

<style>
  .roles-split {
    flex: 1 1 auto;
    min-block-size: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.45fr) minmax(0, 0.9fr);
    gap: var(--space-3);
  }

  .pages-col {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    min-block-size: 0;
  }

  .col-label {
    font-size: 0.86rem;
    font-weight: var(--font-body-bold-weight);
  }

  .col-count {
    font-weight: var(--font-body-weight);
    color: var(--ink-muted);
    font-variant-numeric: lining-nums tabular-nums;
    font-feature-settings: 'lnum' 1, 'tnum' 1;
  }

  .pages-grid {
    flex: 1 1 auto;
    min-block-size: 0;
    padding: 4px;
    margin: -4px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-auto-rows: minmax(5.5rem, 1fr);
    gap: 0.5rem;
    overflow-y: auto;
  }

  .pages-grid.is-empty {
    grid-template-columns: 1fr;
    grid-auto-rows: 1fr;
  }

  .page-tile {
    position: relative;
    min-block-size: 5.5rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--spine-bg);
  }

  .page-tile img {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

  .tile-remove {
    position: absolute;
    inset-block-start: 0.25rem;
    inset-inline-end: 0.25rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 1.55rem;
    block-size: 1.55rem;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
  }

  .tile-remove:hover:not(:disabled) {
    background: var(--danger);
    border-color: var(--danger);
    color: var(--accent-ink);
  }

  .add-tile {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 0.3rem;
    min-block-size: 5.5rem;
    padding: 0.5rem;
    border: 1.5px dashed var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink-muted);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    cursor: pointer;
    text-align: center;
    transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease;
  }

  .add-tile:hover:not(.is-disabled),
  .add-tile.is-dragging {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }

  .add-tile.is-disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .add-tile:has(:focus-visible:not([data-pointer-focus])) {
    border-style: solid;
    border-color: var(--border-strong);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  @media (max-width: 600px) {
    .roles-split {
      flex: 0 0 auto;
      grid-template-columns: 1fr;
    }

    .pages-grid {
      overflow-y: visible;
    }

    .pages-grid.is-empty .add-tile {
      min-block-size: 7.5rem;
    }
  }
</style>
