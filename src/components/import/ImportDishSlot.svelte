<script lang="ts">
  /**
   * Compact, integrated Dish photo drop-slot shared by Scan and Text import modes.
   */
  import Icon from '$components/ui/Icon.svelte';
  import type { PhotoPreview } from '$lib/import/input';

  interface Props {
    photo: PhotoPreview | null;
    busy: boolean;
    onSelect: (file: File) => void;
    onClear: () => void;
  }

  const { photo, busy, onSelect, onClear }: Props = $props();

  let dragging = $state(false);

  function handleChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) onSelect(file);
    input.value = '';
  }

  function handleDragOver(e: DragEvent): void {
    e.preventDefault();
    if (!busy) dragging = true;
  }

  function handleDrop(e: DragEvent): void {
    e.preventDefault();
    dragging = false;
    const file = e.dataTransfer?.files?.[0];
    if (!busy && file) onSelect(file);
  }
</script>

<div class="dish-col">
  <span class="col-label">Dish photo</span>

  {#if photo}
    <div class="dish-preview">
      <img src={photo.url} alt={photo.file.name || 'Dish photo'} />
      <button
        type="button"
        class="tile-remove"
        aria-label="Remove dish photo"
        title="Remove dish photo"
        disabled={busy}
        onclick={onClear}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  {:else}
    <label
      class={['dish-drop', dragging && 'is-dragging', busy && 'is-disabled']}
      ondragover={handleDragOver}
      ondragleave={() => (dragging = false)}
      ondrop={handleDrop}
    >
      <Icon name="camera" size={20} />
      <span>Optional</span>
      <input
        type="file"
        accept="image/*"
        class="sr-only"
        disabled={busy}
        onchange={handleChange}
      />
    </label>
  {/if}
</div>

<style>
  .dish-col {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    min-block-size: 0;
  }

  .col-label {
    font-size: 0.86rem;
    font-weight: var(--font-body-bold-weight);
  }

  .dish-drop,
  .dish-preview {
    flex: 1 1 auto;
    min-block-size: 8rem;
    position: relative;
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .dish-drop {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 0.3rem;
    padding: var(--space-3);
    border: 1.5px dashed var(--ink-faint);
    background: var(--surface-bright);
    color: var(--ink-muted);
    font-size: 0.82rem;
    font-weight: var(--font-body-bold-weight);
    cursor: pointer;
    text-align: center;
    transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease;
  }

  .dish-drop:hover:not(.is-disabled),
  .dish-drop.is-dragging {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }

  .dish-drop.is-disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .dish-drop:has(:focus-visible) {
    border-style: solid;
    border-color: var(--border-strong);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .dish-preview {
    border: 1.5px solid var(--border-strong);
    background: var(--spine-bg);
  }

  .dish-preview img {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

  .tile-remove {
    position: absolute;
    inset-block-start: 0.3rem;
    inset-inline-end: 0.3rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 1.6rem;
    block-size: 1.6rem;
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

  @media (max-width: 600px) {
    .dish-drop,
    .dish-preview {
      min-block-size: 6.5rem;
    }
  }
</style>
