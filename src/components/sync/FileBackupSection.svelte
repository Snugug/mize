<script lang="ts">
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { exportRecipeBook, importRecipeBook } from '$lib/sync/session.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    onImported: () => void;
  }

  const { onImported }: Props = $props();

  let importing = $state(false);
  let backupError = $state('');

  async function handleExport(): Promise<void> {
    backupError = '';
    try {
      await exportRecipeBook();
    } catch {
      backupError = 'Export failed.';
    }
  }

  async function handleImport(e: Event): Promise<void> {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    importing = true;
    backupError = '';
    try {
      await importRecipeBook(file);
      await loadCookbook();
      onImported();
    } catch {
      backupError = 'Invalid .recipebook file.';
    } finally {
      importing = false;
      input.value = '';
    }
  }
</script>

<section class="backup-section" aria-label="File backup">
  {#if backupError}
    <p class="status-err" role="alert">{backupError}</p>
  {/if}
  <div class="backup-actions">
    <button
      type="button"
      class="btn"
      title="Export .recipebook"
      onclick={handleExport}
    >
      <Icon name="download" size={16} />
      <span>Export</span>
    </button>

    <label class="btn" title="Import .recipebook">
      <Icon name="upload" size={16} />
      <span>Import</span>
      <!-- Omit accept: iOS WebKit drops unknown extensions (.recipebook/.mizerecipe) and
           filters Files strictly to public.json when application/json is set, greying out backups. -->
      <input
        type="file"
        class="sr-only"
        disabled={importing}
        onchange={handleImport}
      />
    </label>
  </div>
</section>

<style>
  .backup-section {
    display: grid;
    gap: var(--space-3);
  }

  .status-err {
    color: var(--danger);
    font-size: 0.92rem;
  }

  .backup-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
  }

  @container sync (inline-size < 14rem) {
    .backup-actions {
      grid-template-columns: 1fr;
    }
  }
</style>
