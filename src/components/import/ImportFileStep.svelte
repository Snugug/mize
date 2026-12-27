<script lang="ts">
  /**
   * Dedicated `.mizerecipe` file import pane: centered square drop target.
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    busy: boolean;
    onSelectFile: (file: File) => void;
  }

  const { busy, onSelectFile }: Props = $props();

  let dragging = $state(false);

  function handleChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) onSelectFile(file);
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
    if (!busy && file) onSelectFile(file);
  }
</script>

<div class="file-pane">
  <label
    class={['file-drop', dragging && 'is-dragging', busy && 'is-disabled']}
    ondragover={handleDragOver}
    ondragleave={() => (dragging = false)}
    ondrop={handleDrop}
  >
    <Icon name="upload-file" size={26} />
    <span class="drop-title">.mizerecipe file</span>
    <!-- Omit accept: iOS WebKit drops unknown extensions (.mizerecipe/.recipebook) and
         filters Files strictly to public.json when application/json is set, greying out files. -->
    <input
      type="file"
      disabled={busy}
      class="sr-only"
      onchange={handleChange}
    />
  </label>
</div>

<style>
  .file-pane {
    flex: 1 1 auto;
    min-block-size: 0;
    display: grid;
    place-items: center;
  }

  .file-drop {
    aspect-ratio: 1 / 1;
    block-size: min(100%, 14rem);
    max-inline-size: 100%;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 0.5rem;
    padding: var(--space-4);
    border: 1.5px dashed var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    cursor: pointer;
    text-align: center;
    transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease;
  }

  .drop-title {
    font-size: 0.9rem;
    font-weight: var(--font-body-bold-weight);
  }

  .file-drop:hover:not(.is-disabled),
  .file-drop.is-dragging {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }

  .file-drop.is-disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .file-drop:has(:focus-visible) {
    border-style: solid;
    border-color: var(--border-strong);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }
</style>
