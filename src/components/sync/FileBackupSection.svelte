<script lang="ts">
  import { tick } from 'svelte';
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import { exportRecipeBook, importRecipeBook } from '$lib/sync/session.svelte';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';
  import Icon from '$components/ui/Icon.svelte';

  let fileInputEl = $state<HTMLInputElement>();
  let exporting = $state(false);
  let importing = $state(false);
  let backupError = $state('');
  let importSummary = $state('');

  const busy = $derived(exporting || importing);

  async function handleExport(): Promise<void> {
    if (busy) return;
    exporting = true;
    backupError = '';
    try {
      await exportRecipeBook();
    } catch {
      backupError = 'Export failed.';
    } finally {
      exporting = false;
    }
  }

  async function handleImport(e: Event): Promise<void> {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || busy) return;
    importing = true;
    backupError = '';
    importSummary = '';
    try {
      const summary = await importRecipeBook(file);
      await loadCookbook();
      importSummary = `Imported ${formatMergeSummary(summary)}.`;
    } catch {
      backupError = 'Invalid .recipebook file.';
    } finally {
      importing = false;
      input.value = '';
      await tick();
      if (document.activeElement === document.body && fileInputEl) {
        fileInputEl.focus();
        suppressPointerFocusIfNeeded(fileInputEl);
      }
    }
  }
</script>

<section class="sync-card backup-card" aria-labelledby="file-backup-heading">
  <h2 id="file-backup-heading">File Backup</h2>

  <div class="backup-actions">
    <button
      type="button"
      class="btn"
      aria-label="Export .recipebook backup"
      title="Export .recipebook"
      aria-disabled={busy ? 'true' : undefined}
      onclick={handleExport}
    >
      <Icon name="download" size={16} />
      <span>Export</span>
    </button>

    <label class="btn" title="Import .recipebook">
      <Icon name="upload" size={16} />
      <span>Import</span>
      <input
        bind:this={fileInputEl}
        type="file"
        accept=".recipebook,.mizerecipe,application/json"
        aria-label="Import .recipebook or .mizerecipe"
        class="sr-only"
        disabled={busy}
        onchange={handleImport}
      />
    </label>
  </div>

  <div class="backup-footer">
    <div class="sync-feedback-slot">
      <p class="sync-status-err" role="alert">{backupError}</p>
      <p class="sync-status-ok tabular" aria-live="polite" aria-atomic="true">
        {importSummary}
      </p>
    </div>

    {#if importSummary}
      <a href={href('/')} class="btn btn-sm">View Recipes</a>
    {/if}
  </div>
</section>

<style>
  .backup-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
  }

  .backup-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-block-size: 2.25rem;
  }

  @container (inline-size < 14rem) {
    .backup-actions {
      grid-template-columns: 1fr;
    }
  }
</style>
