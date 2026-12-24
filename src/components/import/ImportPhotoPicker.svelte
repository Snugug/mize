<script lang="ts">
  /**
   * Multi-photo picker, drag-and-drop zone, and removable thumbnail strip with
   * optional "Use as dish photo" toggle per photo.
   */
  import Icon from '$components/ui/Icon.svelte';
  import { MAX_IMPORT_IMAGES, type PhotoPreview } from '$lib/import/input';

  interface Props {
    photos: PhotoPreview[];
    dishPhotoId?: string;
    busy: boolean;
    onAddPhotos: (files: FileList | File[]) => void;
    onRemovePhoto: (id: string) => void;
    onToggleDishPhoto: (id: string) => void;
  }

  const {
    photos,
    dishPhotoId,
    busy,
    onAddPhotos,
    onRemovePhoto,
    onToggleDishPhoto,
  }: Props = $props();

  let dragging = $state(false);

  function handleFileChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      onAddPhotos(input.files);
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
    if (busy || !e.dataTransfer?.files.length) return;
    onAddPhotos(e.dataTransfer.files);
  }
</script>

<div class="field-group">
  <span class="field-label">
    Photos <span class="label-meta">({photos.length}/{MAX_IMPORT_IMAGES})</span>
  </span>

  <label
    class={['photo-drop', dragging && 'is-dragging', busy && 'is-disabled']}
    ondragover={handleDragOver}
    ondragleave={() => (dragging = false)}
    ondrop={handleDrop}
  >
    <Icon name="photo-add" size={20} />
    <span>Add, drop, or paste photos</span>
    <input
      type="file"
      accept="image/*"
      multiple
      disabled={busy || photos.length >= MAX_IMPORT_IMAGES}
      class="sr-only"
      onchange={handleFileChange}
    />
  </label>

  {#if photos.length > 0}
    <ul class="photo-strip" aria-label="Attached photos">
      {#each photos as photo (photo.id)}
        <li class={['photo-tile', dishPhotoId === photo.id && 'is-dish']}>
          <img src={photo.url} alt={photo.file.name || 'Recipe photo'} />
          <button
            type="button"
            class={['tile-dish', dishPhotoId === photo.id && 'active']}
            aria-pressed={dishPhotoId === photo.id}
            aria-label={`Use ${photo.file.name || 'photo'} as dish photo`}
            title={dishPhotoId === photo.id
              ? 'Dish photo (click to unset)'
              : 'Use as dish photo'}
            disabled={busy}
            onclick={() => onToggleDishPhoto(photo.id)}
          >
            <Icon name="camera" size={13} />
            {#if dishPhotoId === photo.id}<span>Dish</span>{/if}
          </button>
          <button
            type="button"
            class="tile-remove"
            aria-label={`Remove ${photo.file.name || 'photo'}`}
            title="Remove photo"
            disabled={busy}
            onclick={() => onRemovePhoto(photo.id)}
          >
            <Icon name="close" size={14} />
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .field-group {
    display: grid;
    gap: 0.35rem;
  }

  .field-label {
    font-weight: var(--font-body-bold-weight);
    font-size: 0.9rem;
  }

  .label-meta {
    font-weight: var(--font-body-weight);
    color: var(--ink-muted);
  }

  .photo-drop {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-block-size: 3rem;
    padding: 0.65rem var(--space-3);
    border: 1.5px dashed var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    font-size: 0.9rem;
    font-weight: var(--font-body-bold-weight);
    cursor: pointer;
    transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease;
  }

  .photo-drop:hover:not(.is-disabled),
  .photo-drop.is-dragging {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }

  .photo-drop.is-disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .photo-drop:has(:focus-visible) {
    border-style: solid;
    border-color: var(--border-strong);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .photo-strip {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(5.5rem, 1fr));
    gap: 0.5rem;
  }

  .photo-tile {
    position: relative;
    aspect-ratio: 4 / 3;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--spine-bg);
  }

  .photo-tile.is-dish {
    border-color: var(--accent);
    box-shadow: 0 0 0 1.5px var(--accent);
  }

  .photo-tile img {
    display: block;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .tile-dish {
    position: absolute;
    inset-block-end: 0.25rem;
    inset-inline-start: 0.25rem;
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    min-inline-size: 1.6rem;
    block-size: 1.55rem;
    padding: 0 0.3rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
  }

  .tile-dish:hover:not(:disabled),
  .tile-dish.active {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
  }

  .tile-remove {
    position: absolute;
    inset-block-start: 0.25rem;
    inset-inline-end: 0.25rem;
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
</style>
