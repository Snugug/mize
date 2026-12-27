<script lang="ts">
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import { exportRecipeBook, importRecipeBook } from '$lib/sync/session.svelte';
  import Icon from '$components/ui/Icon.svelte';

  let exporting = $state(false);
  let importing = $state(false);
  let backupError = $state('');
  let importSummary = $state('');

  const busy = $derived(exporting || importing);
  const visibleSummary = $derived(backupError ? '' : importSummary);

  async function handleExport(): Promise<void> {
    if (busy) return;
    exporting = true;
    backupError = '';
    importSummary = '';
    try {
      await exportRecipeBook();
    } catch {
      backupError = 'Export failed.';
    } finally {
      exporting = false;
    }
  }

  function handleImportClick(e: MouseEvent): void {
    if (busy) e.preventDefault();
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
      backupError = 'Invalid backup or recipe file.';
    } finally {
      importing = false;
      input.value = '';
    }
  }
</script>

<section
  class="sync-card backup-card"
  aria-labelledby="file-backup-heading"
  aria-busy={busy || undefined}
>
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

    <label class="btn" title="Import .recipebook or .mizerecipe">
      <Icon name="upload" size={16} />
      <span>Import</span>
      <input
        type="file"
        accept=".recipebook,.mizerecipe,application/json"
        aria-label="Import .recipebook or .mizerecipe"
        aria-disabled={busy ? 'true' : undefined}
        class="sr-only"
        onclick={handleImportClick}
        onchange={handleImport}
      />
    </label>
  </div>

  <div class="backup-footer">
    <div class="sync-feedback-slot backup-feedback">
      <p class="sync-status-err sync-status-text" role="alert">{backupError}</p>
      <p
        class="sync-status-ok sync-status-text tabular"
        title={visibleSummary || undefined}
        aria-live="polite"
        aria-atomic="true"
      >
        {visibleSummary}
      </p>
    </div>

    {#if visibleSummary}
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
    min-block-size: 2.75rem;
    flex-wrap: nowrap;
  }

  .backup-feedback {
    flex: 1 1 0;
    min-inline-size: 0;
  }

  @container (inline-size < 14rem) {
    .backup-actions {
      grid-template-columns: 1fr;
    }
  }
</style>
