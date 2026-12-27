<script lang="ts">
  /**
   * Flat File Backup pane for SyncDialog matching ImportFileStep's clean drop-target aesthetic.
   * Busy progress and error toast surface on SyncDialog's edge overlays; status stays in a
   * reserved 1-line slot for zero layout shift.
   */
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import { exportRecipeBook, importRecipeBook } from '$lib/sync/session.svelte';
  import Icon from '$components/ui/Icon.svelte';

  export interface FilePaneState {
    busy: boolean;
    error: string;
  }

  interface Props {
    onStateChange: (state: FilePaneState) => void;
  }

  const { onStateChange }: Props = $props();

  let busy = $state(false);
  let status = $state('');
  let dragging = $state(false);

  function publish(next: FilePaneState, nextStatus = ''): void {
    busy = next.busy;
    status = nextStatus;
    onStateChange(next);
  }

  async function handleExport(): Promise<void> {
    if (busy) return;
    publish({ busy: true, error: '' }, 'Exporting…');
    try {
      await exportRecipeBook();
      publish({ busy: false, error: '' }, 'Backup exported.');
    } catch {
      publish({ busy: false, error: 'Export failed.' }, '');
    }
  }

  async function runImport(file: File): Promise<void> {
    if (busy) return;
    publish({ busy: true, error: '' }, 'Importing…');
    try {
      const summary = await importRecipeBook(file);
      await loadCookbook();
      publish({ busy: false, error: '' }, `Imported ${formatMergeSummary(summary)}.`);
    } catch {
      publish({ busy: false, error: 'Invalid backup or recipe file.' }, '');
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
      <!-- Omit accept: iOS WebKit drops unknown extensions (.recipebook/.mizerecipe) and
           filters Files strictly to public.json when application/json is set, greying out backups. -->
      <input
        type="file"
        aria-label="Import .recipebook or .mizerecipe"
        aria-disabled={busy ? 'true' : undefined}
        class="sr-only"
        onclick={handleImportClick}
        onchange={handleImportChange}
      />
    </label>
  </div>

  <p
    class={['file-status tabular', !busy && status && 'is-ok']}
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    {status}
  </p>
</div>

<style>
  .file-pane {
    container-type: inline-size;
    flex: 1 1 auto;
    min-block-size: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    gap: var(--space-3);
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

  .file-status {
    inline-size: min(100%, 24rem);
    block-size: 1.35rem;
    line-height: 1.35rem;
    font-size: 0.84rem;
    color: var(--ink-muted);
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-status.is-ok {
    color: var(--accent);
    font-weight: var(--font-body-bold-weight);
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
