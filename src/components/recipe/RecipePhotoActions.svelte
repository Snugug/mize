<script lang="ts">
  /**
   * Corner icon action bar for RecipePhotoPanel: Paste (always) plus Replace and Remove when filled.
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    hasPhoto: boolean;
    pasting: boolean;
    onPasteClick: () => void;
    onFileChange: (e: Event) => void;
    onRemovePhoto: () => void;
  }

  const {
    hasPhoto,
    pasting,
    onPasteClick,
    onFileChange,
    onRemovePhoto,
  }: Props = $props();
</script>

<div class={['photo-overlay-actions', !hasPhoto && 'is-empty']}>
  <button
    type="button"
    class="photo-icon-btn"
    title="Paste photo"
    aria-label="Paste photo"
    disabled={pasting}
    onclick={onPasteClick}
  >
    <Icon name="paste" size={18} />
  </button>
  {#if hasPhoto}
    <label
      class="photo-icon-btn"
      title="Replace photo"
      aria-label="Replace photo"
    >
      <Icon name="camera" size={18} />
      <input
        type="file"
        accept="image/*"
        class="sr-only"
        onchange={onFileChange}
      />
    </label>
    <button
      type="button"
      class="photo-icon-btn photo-danger"
      title="Remove photo"
      aria-label="Remove photo"
      onclick={onRemovePhoto}
    >
      <Icon name="trash" size={18} />
    </button>
  {/if}
</div>

<style>
  .photo-overlay-actions {
    position: absolute;
    inset-block-start: 0.65rem;
    inset-inline-end: 0.65rem;
    z-index: 2;
    display: inline-flex;
    align-items: stretch;
    block-size: var(--ctrl-h, 2.5rem);
    border-radius: var(--radius-md);
    box-shadow: 0 2px 8px rgb(36 21 11 / 0.32);
  }

  .photo-overlay-actions.is-empty {
    inset-block-start: calc(var(--space-3) + 0.45rem);
    inset-inline-end: calc(var(--space-3) + 0.45rem);
    box-shadow: none;
  }

  .photo-icon-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--ctrl-h, 2.5rem);
    block-size: 100%;
    padding: 0;
    border: 1.5px solid var(--border-strong);
    border-radius: 0;
    background: var(--surface);
    color: var(--ink);
    cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .photo-icon-btn + .photo-icon-btn {
    margin-inline-start: -1.5px;
  }

  .photo-icon-btn:first-child {
    border-start-start-radius: var(--radius-md);
    border-end-start-radius: var(--radius-md);
  }

  .photo-icon-btn:last-child {
    border-start-end-radius: var(--radius-md);
    border-end-end-radius: var(--radius-md);
  }

  .photo-icon-btn:hover:not(:disabled) {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .photo-icon-btn.photo-danger:hover {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--danger);
    color: var(--danger);
  }

  .photo-icon-btn:focus-visible,
  .photo-icon-btn:has(:focus-visible) {
    z-index: 2;
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }
</style>
