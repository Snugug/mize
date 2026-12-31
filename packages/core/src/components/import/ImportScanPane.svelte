<script lang="ts">
  /**
   * Dedicated Scan pane: 3×2 square grid (up to 6 recipe pages) flowing across
   * and down, plus a primary native Document Scanner action when running on
   * iOS/Android with `nativeOcrScanner` enabled.
   */
  import { onMount } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import { MAX_IMPORT_IMAGES, type PhotoPreview } from '$lib/import/input';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';

  interface Props {
    pages: PhotoPreview[];
    busy: boolean;
    focusOnMount?: boolean;
    nativeScannerAvailable?: boolean;
    onScanNative?: () => void;
    onAddPages: (files: FileList | File[]) => void;
    onRemovePage: (id: string) => void;
  }

  const {
    pages,
    busy,
    focusOnMount = false,
    nativeScannerAvailable = false,
    onScanNative,
    onAddPages,
    onRemovePage,
  }: Props = $props();

  let dragging = $state(false);
  let gridEl = $state<HTMLDivElement | undefined>(undefined);
  let scanBtnEl = $state<HTMLButtonElement | undefined>(undefined);
  let addInputEl = $state<HTMLInputElement | undefined>(undefined);

  onMount(() => {
    if (!focusOnMount) return;
    const target =
      scanBtnEl ??
      addInputEl ??
      gridEl?.querySelector<HTMLElement>('.tile-remove, input[type="file"]');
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

<div class="scan-pane">
  {#if nativeScannerAvailable && onScanNative}
    <div class="native-scan-bar">
      <button
        bind:this={scanBtnEl}
        type="button"
        class="btn btn-primary native-scan-btn"
        disabled={busy}
        onclick={onScanNative}
      >
        <Icon name="scan" size={18} />
        <span>Scan Cookbook Pages</span>
      </button>
    </div>
  {/if}

  <div
    bind:this={gridEl}
    class="pages-grid"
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
        <Icon name="photo-add" size={22} />
        <span>Add page</span>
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

<style>
  .scan-pane {
    flex: 1 1 auto;
    min-block-size: 0;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .native-scan-bar {
    display: flex;
    justify-content: flex-start;
  }

  .native-scan-btn {
    inline-size: 100%;
    min-block-size: 2.75rem;
  }

  .pages-grid {
    flex: 1 1 auto;
    min-block-size: 0;
    padding: 4px;
    margin: -4px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    align-content: start;
    gap: 0.625rem;
  }

  .page-tile,
  .add-tile {
    aspect-ratio: 1 / 1;
    inline-size: 100%;
  }

  .page-tile {
    position: relative;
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
    gap: 0.35rem;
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
</style>
