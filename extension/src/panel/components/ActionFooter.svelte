<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';
  import type { ExportAction } from '../controller.svelte';

  interface Props {
    disabled: boolean;
    preparing: ExportAction | null;
    downloaded: boolean;
    onSyncQr: () => void;
    onDownload: () => void;
  }

  const { disabled, preparing, downloaded, onSyncQr, onDownload }: Props =
    $props();
</script>

<footer class="action-footer">
  <button
    type="button"
    class="btn btn-primary footer-btn"
    disabled={disabled || preparing !== null}
    onclick={onSyncQr}
  >
    <Icon name="sync" size={18} />
    <span>{preparing === 'sync' ? 'Preparing…' : 'Sync QR'}</span>
  </button>

  <button
    type="button"
    class="btn footer-btn"
    disabled={disabled || preparing !== null}
    onclick={onDownload}
  >
    <Icon name={downloaded ? 'check' : 'download'} size={18} />
    <span>
      {#if preparing === 'download'}
        Preparing…
      {:else if downloaded}
        Saved
      {:else}
        .mizerecipe
      {/if}
    </span>
  </button>
</footer>

<style>
  .action-footer {
    position: sticky;
    inset-block-end: 0;
    z-index: 15;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
    padding: 0.65rem 0.75rem;
    background: var(--surface);
    border-block-start: 1.5px solid var(--border-strong);
  }

  .footer-btn {
    inline-size: 100%;
    min-inline-size: 0;
    padding-inline: 0.5rem;
  }
</style>
