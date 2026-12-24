<script lang="ts">
  /**
   * Full-height framed recipe photo panel with empty dropzone and corner icon controls.
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    name: string;
    previewUrl?: string;
    onPhotoFile: (file: File) => void;
    onRemovePhoto: () => void;
  }

  const { name, previewUrl, onPhotoFile, onRemovePhoto }: Props = $props();

  function handleFileChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) onPhotoFile(file);
    input.value = '';
  }
</script>

<div class={['photo-panel', Boolean(previewUrl) && 'has-photo']}>
  {#if previewUrl}
    <img src={previewUrl} alt={name || 'Recipe'} class="photo-preview-img" />
    <div class="photo-overlay-actions">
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
          onchange={handleFileChange}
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
    </div>
  {:else}
    <label class="photo-dropzone">
      <Icon name="camera" size={24} />
      <span>Add Photo</span>
      <input
        type="file"
        accept="image/*"
        class="sr-only"
        onchange={handleFileChange}
      />
    </label>
  {/if}
</div>

<style>
  .photo-panel {
    position: relative;
    display: grid;
    border-block-start: 1.5px solid var(--border-strong);
    background: var(--surface);
    min-block-size: 6rem;
  }

  .photo-panel.has-photo {
    aspect-ratio: 16 / 9;
    min-block-size: 11rem;
    background: var(--spine-bg);
  }

  @media (min-width: 780px) {
    .photo-panel {
      border-block-start: 0;
      border-inline-start: 1.5px solid var(--border-strong);
      min-block-size: 0;
    }

    .photo-panel.has-photo {
      aspect-ratio: auto;
      min-block-size: 0;
    }
  }

  .photo-dropzone {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 0.45rem;
    margin: var(--space-3);
    padding: var(--space-4);
    border: 1.5px dashed var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    font-size: 0.88rem;
    font-weight: var(--font-body-bold-weight);
    cursor: pointer;
    transition: border-color 120ms ease, color 120ms ease;
  }

  .photo-dropzone :global(.icon) {
    color: var(--ink-muted);
    transition: color 120ms ease;
  }

  .photo-dropzone:hover {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
  }

  .photo-dropzone:hover :global(.icon) {
    color: var(--accent);
  }

  .photo-dropzone:has(:focus-visible) {
    border-style: solid;
    border-color: var(--border-strong);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .photo-preview-img {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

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

  .photo-icon-btn:hover {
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
