<script lang="ts">
  /**
   * Full-height framed recipe photo panel with click, drag-and-drop, and clipboard paste support.
   */
  import { onDestroy } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import RecipePhotoActions from '$components/recipe/RecipePhotoActions.svelte';
  import RecipePhotoPager from '$components/recipe/RecipePhotoPager.svelte';
  import {
    mayCarryImage,
    readImageFromClipboard,
    resolveImageFromDataTransfer,
  } from '$lib/media/image-transfer';

  interface Props {
    name: string;
    previewUrl?: string;
    photoIndex?: number;
    photoTotal?: number;
    onPrevPhoto?: () => void;
    onNextPhoto?: () => void;
    onPhotoFile: (file: File) => void;
    onRemovePhoto: () => void;
  }

  const {
    name,
    previewUrl,
    photoIndex = 0,
    photoTotal = 0,
    onPrevPhoto,
    onNextPhoto,
    onPhotoFile,
    onRemovePhoto,
  }: Props = $props();

  let dragDepth = $state(0);
  let pasting = $state(false);
  let notice = $state('');
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  const dragging = $derived(dragDepth > 0);

  onDestroy(() => {
    if (noticeTimer) clearTimeout(noticeTimer);
  });

  function showNotice(text: string): void {
    notice = text;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = '';
      noticeTimer = null;
    }, 2400);
  }

  function handleFileChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      notice = '';
      onPhotoFile(file);
    }
    input.value = '';
  }

  function handleDragEnter(e: DragEvent): void {
    if (!mayCarryImage(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth += 1;
  }

  function handleDragOver(e: DragEvent): void {
    if (!mayCarryImage(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(e: DragEvent): void {
    if (dragDepth === 0) return;
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
  }

  async function handleDrop(e: DragEvent): Promise<void> {
    if (!mayCarryImage(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth = 0;
    const file = await resolveImageFromDataTransfer(e.dataTransfer);
    if (file) {
      notice = '';
      onPhotoFile(file);
    } else {
      showNotice('Could not read dropped image');
    }
  }

  async function handlePanelPaste(e: ClipboardEvent): Promise<void> {
    const file = await resolveImageFromDataTransfer(e.clipboardData);
    if (file) {
      e.preventDefault();
      notice = '';
      onPhotoFile(file);
    }
  }

  async function handlePasteClick(): Promise<void> {
    if (pasting) return;
    pasting = true;
    try {
      const result = await readImageFromClipboard();
      if (result.status === 'ok') {
        notice = '';
        onPhotoFile(result.file);
      } else if (result.status === 'denied') {
        showNotice('Clipboard blocked');
      } else {
        showNotice('No image in clipboard');
      }
    } finally {
      pasting = false;
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class={['photo-panel', Boolean(previewUrl) && 'has-photo', dragging && 'is-dragging']}
  ondragenter={handleDragEnter}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
  onpaste={handlePanelPaste}
>
  {#if previewUrl}
    <img src={previewUrl} alt={name || 'Recipe'} class="photo-preview-img" />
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

  <RecipePhotoActions
    hasPhoto={Boolean(previewUrl)}
    {pasting}
    onPasteClick={handlePasteClick}
    onFileChange={handleFileChange}
    {onRemovePhoto}
  />

  {#if previewUrl && photoTotal > 1 && onPrevPhoto && onNextPhoto}
    <RecipePhotoPager
      index={photoIndex}
      total={photoTotal}
      onPrev={onPrevPhoto}
      onNext={onNextPhoto}
    />
  {/if}

  {#if notice}
    <p class="photo-notice" role="status" aria-live="polite">{notice}</p>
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

  .photo-dropzone:hover,
  .photo-panel.is-dragging .photo-dropzone {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
  }

  .photo-panel.is-dragging .photo-dropzone {
    background: var(--accent-soft);
  }

  .photo-dropzone:hover :global(.icon),
  .photo-panel.is-dragging .photo-dropzone :global(.icon) {
    color: var(--accent);
  }

  .photo-panel.has-photo.is-dragging::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 3;
    pointer-events: none;
    background: rgb(184 74 27 / 0.16);
    box-shadow: inset 0 0 0 3px var(--accent);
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

  .photo-notice {
    position: absolute;
    inset-block-end: 0.65rem;
    inset-inline: 0.75rem;
    z-index: 3;
    justify-self: center;
    padding: 0.25rem 0.6rem;
    border-radius: var(--radius-md);
    background: var(--spine-bg);
    color: var(--spine-ink);
    font-size: 0.78rem;
    font-weight: var(--font-body-bold-weight);
    pointer-events: none;
  }
</style>
