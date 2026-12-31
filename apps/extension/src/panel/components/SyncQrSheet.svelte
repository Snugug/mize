<script lang="ts">
  import Dialog from '$components/ui/Dialog.svelte';
  import { formatCode } from '$lib/sync/code';
  import type { SingleSyncState } from '../../sync/single-sync';

  interface Props {
    open: boolean;
    syncState: SingleSyncState | null;
    onRetry: () => void;
    onClose: () => void;
  }

  const { open, syncState, onRetry, onClose }: Props = $props();
</script>

<Dialog {open} title="Sync" {onClose}>
  {#snippet body()}
    <div class="sync-body">
      <section class="sync-section" aria-live="polite" aria-label="Device sync">
        {#if !syncState || syncState.phase === 'preparing'}
          <p class="status">Starting sync…</p>
        {:else if syncState.phase === 'waiting'}
          <div class="code-display" data-sync-url={syncState.deepLink}>
            <span class="code-text tabular">{formatCode(syncState.code)}</span>
            {#if syncState.qrSvg}
              <div class="qr">{@html syncState.qrSvg}</div>
            {/if}
          </div>
        {:else if syncState.phase === 'done'}
          <div class="status-box">
            <p class="status-ok">Sync complete.</p>
            <button type="button" class="btn btn-sm" onclick={onClose}>
              Done
            </button>
          </div>
        {:else if syncState.phase === 'failed'}
          <div class="status-box">
            <p class="status-err">{syncState.error}</p>
            <button type="button" class="btn btn-sm" onclick={onRetry}>
              Retry
            </button>
          </div>
        {:else}
          <p class="status">
            {#if syncState.phase === 'connecting'}
              Connecting…
            {:else}
              Sending recipe…
            {/if}
          </p>
        {/if}
      </section>
    </div>
  {/snippet}
</Dialog>

<style>
  .sync-body {
    display: grid;
    gap: var(--space-4);
    container: sync / inline-size;
  }

  .sync-section {
    display: grid;
    gap: var(--space-3);
  }

  .code-display {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
  }

  .code-text {
    font-family: var(--font-mono);
    font-size: clamp(1.25rem, 6cqi, 1.55rem);
    font-weight: 700;
    letter-spacing: 0.12em;
    color: var(--ink);
  }

  .qr {
    inline-size: min(9.5rem, 100%);
    aspect-ratio: 1;
    border-radius: var(--radius-sm);
    overflow: hidden;
    border: 1px solid var(--border);
    background: #fff;
  }

  .qr :global(svg) {
    display: block;
    inline-size: 100%;
    block-size: 100%;
  }

  .status-box {
    display: grid;
    justify-items: start;
    gap: 0.5rem;
  }

  .status {
    color: var(--ink-muted);
    font-size: 0.92rem;
  }

  .status-ok {
    color: var(--accent);
    font-weight: var(--font-body-bold-weight);
  }

  .status-err {
    color: var(--danger);
    font-size: 0.92rem;
  }
</style>
