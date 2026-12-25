<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import { formatCode } from '$lib/sync/code';
  import type { SingleSyncState } from '../../sync/single-sync';

  interface Props {
    open: boolean;
    recipeName: string;
    syncState: SingleSyncState | null;
    onRetry: () => void;
    onClose: () => void;
  }

  const { open, recipeName, syncState, onRetry, onClose }: Props = $props();

  let dialogEl = $state<HTMLDialogElement | undefined>(undefined);
  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    if (!dialogEl) return;
    if (open && !dialogEl.open) {
      dialogEl.showModal();
    } else if (!open && dialogEl.open) {
      dialogEl.close();
    }
    if (!open) {
      clearTimeout(copyTimer);
      copied = false;
    }
  });

  onDestroy(() => {
    clearTimeout(copyTimer);
  });

  function handleCancel(e: Event): void {
    e.preventDefault();
    onClose();
  }

  function handleBackdropClick(e: MouseEvent): void {
    if (e.target === dialogEl) onClose();
  }

  async function copyCode(): Promise<void> {
    if (!syncState?.code) return;
    try {
      await navigator.clipboard.writeText(formatCode(syncState.code));
      copied = true;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copied = false;
      }, 2000);
    } catch {
      // Clipboard denied
    }
  }
</script>

<dialog
  bind:this={dialogEl}
  class="sync-dialog"
  aria-labelledby="sync-qr-heading"
  oncancel={handleCancel}
  onclick={handleBackdropClick}
>
  <div class="sync-panel">
    <header class="sync-head">
      <h2 id="sync-qr-heading" class="sync-title">Sync Recipe</h2>
      <button
        type="button"
        class="btn btn-ghost btn-icon close-btn"
        aria-label="Close sync dialog"
        title="Close"
        onclick={onClose}
      >
        <Icon name="close" size={18} />
      </button>
    </header>

    <div class="sync-body">
      <p class="recipe-label" title={recipeName}>{recipeName}</p>

      {#if !syncState || syncState.phase === 'preparing'}
        <p class="sync-status" aria-live="polite">Starting sync…</p>
      {:else if syncState.phase === 'waiting'}
        <div class="qr-box" data-sync-url={syncState.deepLink}>
          <div class="qr-frame">{@html syncState.qrSvg}</div>
          <div class="code-row">
            <span class="code-text tabular">{formatCode(syncState.code)}</span>
            <button
              type="button"
              class="btn btn-sm copy-btn"
              aria-label={copied ? 'Code copied' : 'Copy sync code'}
              title={copied ? 'Copied' : 'Copy code'}
              onclick={copyCode}
            >
              <Icon name={copied ? 'check' : 'copy'} size={16} />
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <p class="origin-note" title={syncState.deepLink}>
            {new URL(syncState.deepLink).host}
          </p>
        </div>
      {:else if syncState.phase === 'connecting'}
        <p class="sync-status" aria-live="polite">Connecting…</p>
      {:else if syncState.phase === 'syncing'}
        <p class="sync-status" aria-live="polite">Sending recipe…</p>
      {:else if syncState.phase === 'done'}
        <p class="sync-ok" aria-live="polite">Recipe synced.</p>
        <button type="button" class="btn btn-primary btn-sm" onclick={onClose}>
          Done
        </button>
      {:else}
        <p class="sync-err" aria-live="polite">{syncState.error}</p>
        <button type="button" class="btn btn-primary btn-sm" onclick={onRetry}>
          Retry
        </button>
      {/if}
    </div>
  </div>
</dialog>

<style>
  .sync-dialog {
    padding: 0;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    inline-size: min(20rem, calc(100vw - 1.5rem));
    box-shadow: var(--shadow-md);
  }

  .sync-panel {
    display: grid;
  }

  .sync-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.6rem 0.75rem;
    border-block-end: 1px solid var(--border);
  }

  .sync-title {
    font-size: 1rem;
  }

  .close-btn {
    min-inline-size: 2.5rem;
    min-block-size: 2.5rem;
  }

  .sync-body {
    display: grid;
    justify-items: center;
    gap: 0.75rem;
    padding: 0.85rem 0.75rem 1rem;
    text-align: center;
  }

  .recipe-label {
    font-weight: var(--font-body-bold-weight);
    font-size: 0.92rem;
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .qr-box {
    display: grid;
    justify-items: center;
    gap: 0.65rem;
    inline-size: 100%;
    padding: 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
  }

  .qr-frame {
    inline-size: min(11rem, 100%);
    aspect-ratio: 1;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: #ffffff;
    overflow: hidden;
  }

  .qr-frame :global(svg) {
    display: block;
    inline-size: 100%;
    block-size: 100%;
  }

  .code-row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }

  .code-text {
    font-family: var(--font-mono);
    font-size: 1.15rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: var(--ink);
  }

  .copy-btn {
    inline-size: 6.5rem;
  }

  .origin-note {
    font-size: 0.76rem;
    color: var(--ink-muted);
  }

  .sync-status {
    color: var(--ink-muted);
    font-size: 0.9rem;
  }

  .sync-ok {
    color: var(--accent);
    font-weight: var(--font-body-bold-weight);
  }

  .sync-err {
    color: var(--danger);
    font-size: 0.88rem;
  }
</style>
