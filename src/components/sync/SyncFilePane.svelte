<script lang="ts">
  /**
   * Flat File Backup pane for SyncDialog matching ImportFileStep's clean drop-target aesthetic.
   * Status and errors surface through SyncDialog's shared zero-shift footer.
   */
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import { exportRecipeBook, importRecipeBook } from '$lib/sync/session.svelte';
  import Icon from '$components/ui/Icon.svelte';

  export interface FilePaneState {
    busy: boolean;
    status: string;
    error: string;
  }

  interface Props {
    onStateChange: (state: FilePaneState) => void;
  }

  const { onStateChange }: Props = $props();

  let busy = $state(false);
  let dragging = $state(false);

  function publish(next: FilePaneState): void {
    busy = next.busy;
    onStateChange(next);
  }

  async function handleExport(): Promise<void> {
    if (busy) return;
    publish({ busy: true, status: 'Exporting backup…', error: '' });
    try {
      await exportRecipeBook();
      publish({ busy: false, status: 'Backup exported.', error: '' });
    } catch {
      publish({ busy: false, status: '', error: 'Export failed.' });
    }
  }

  async function runImport(file: File): Promise<void> {
    if (busy) return;
    publish({ busy: true, status: 'Importing backup…', error: '' });
    try {
      const summary = await importRecipeBook(file);
      await loadCookbook();
      publish({
        busy: false,
        status: `Imported ${formatMergeSummary(summary)}.`,
        error: '',
      });
    } catch {
      publish({
        busy: false,
        status: '',
        error: 'Invalid backup or recipe file.',
      });
    }
  }

  function handleImportClick(e: MouseEvent): void {
    if (busy) e.preventDefault();
  }

  function handleImportChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void runImport(file);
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
    if (file && !busy) void runImport(file);
  }
</script>

<div class="file-pane" aria-busy={busy || undefined}>
  <div class="file-tiles">
    <button
      type="button"
      class="file-tile"
      aria-label="Export .recipebook backup"
      title="Export .recipebook"
      aria-disabled={busy ? 'true' : undefined}
      onclick={() => void handleExport()}
    >
      <Icon name="download" size={26} />
      <span class="tile-title">Export</span>
      <span class="tile-ext">.recipebook</span>
    </button>

    <label
      class={['file-tile file-drop', dragging && 'is-dragging', busy && 'is-disabled']}
      title="Import .recipebook or .mizerecipe"
      ondragover={handleDragOver}
      ondragleave={() => (dragging = false)}
      ondrop={handleDrop}
    >
      <Icon name="upload-file" size={26} />
      <span class="tile-title">Import</span>
      <span class="tile-ext">.recipebook · .mizerecipe</span>
      <input
        type="file"
        accept=".recipebook,.mizerecipe,application/json"
        aria-label="Import .recipebook or .mizerecipe"
        aria-disabled={busy ? 'true' : undefined}
        class="sr-only"
        onclick={handleImportClick}
        onchange={handleImportChange}
      />
    </label>
  </div>
</div>

<style>
  .file-pane {
    container-type: inline-size;
    flex: 1 1 auto;
    min-block-size: 0;
    display: grid;
    place-items: center;
  }

  .file-tiles {
    inline-size: min(100%, 24rem);
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }

  .file-tile {
    aspect-ratio: 1 / 1;
    max-block-size: 12.5rem;
    inline-size: 100%;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 0.35rem;
    padding: var(--space-3);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    cursor: pointer;
    text-align: center;
    transition:
      border-color 120ms ease,
      color 120ms ease,
      background-color 120ms ease;
  }

  .file-drop {
    border-style: dashed;
    border-color: var(--ink-faint);
  }

  .tile-title {
    font-size: 0.92rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1.2;
  }

  .tile-ext {
    font-size: 0.76rem;
    color: var(--ink-muted);
    line-height: 1.2;
  }

  .file-tile:hover:not([aria-disabled='true']):not(.is-disabled),
  .file-drop.is-dragging {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }

  .file-tile:hover:not([aria-disabled='true']):not(.is-disabled) .tile-ext,
  .file-drop.is-dragging .tile-ext {
    color: var(--accent);
  }

  .file-tile[aria-disabled='true'],
  .file-tile.is-disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .file-drop:has(:focus-visible) {
    border-style: solid;
    border-color: var(--border-strong);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  @container (inline-size < 18rem) {
    .file-tiles {
      grid-template-columns: 1fr;
    }

    .file-tile {
      aspect-ratio: auto;
      min-block-size: 5.25rem;
    }
  }
</style>
