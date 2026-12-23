<script lang="ts">
  import { onDestroy } from 'svelte';
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import { formatCode } from '$lib/sync/code';
  import { renderQrSvg } from '$lib/sync/qr';
  import {
    connect,
    exportRecipeBook,
    host,
    importRecipeBook,
    stop,
    syncState,
  } from '$lib/sync/session.svelte';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    open: boolean;
    initialCode?: string;
    onClose: () => void;
  }

  const { open, initialCode, onClose }: Props = $props();

  let peerCode = $state('');
  let importing = $state(false);
  let backupError = $state('');
  let offline = $state(typeof navigator !== 'undefined' && !navigator.onLine);

  const onOnline = (): void => {
    offline = false;
  };
  const onOffline = (): void => {
    offline = true;
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  }

  onDestroy(() => {
    stop();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    }
  });

  $effect(() => {
    if (!open) {
      stop();
      return;
    }
    if (offline) return;
    if (initialCode) {
      peerCode = initialCode;
      void connect(initialCode, () => void loadCookbook());
    } else {
      void host(() => void loadCookbook());
    }
  });

  const shareLink = $derived(
    syncState.code && typeof window !== 'undefined'
      ? `${window.location.origin}${href(`/sync/${syncState.code}`)}`
      : '',
  );

  const qrSvg = $derived(shareLink ? renderQrSvg(shareLink) : '');

  function handleConnect(e: SubmitEvent): void {
    e.preventDefault();
    if (!peerCode.trim()) return;
    void connect(peerCode, () => void loadCookbook());
  }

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
      onClose();
    } catch {
      backupError = 'Invalid .recipebook file.';
    } finally {
      importing = false;
      input.value = '';
    }
  }
</script>

<Dialog {open} title="Sync & Backup" {onClose}>
  {#snippet body()}
    <div class="sync-body">
      <section class="sync-section" aria-live="polite" aria-label="Device sync">
        {#if offline}
          <p class="status">Offline</p>
        {:else if syncState.phase === 'waiting'}
          <div class="pair-box">
            <div class="code-display">
              <span class="code-text tabular">{formatCode(syncState.code)}</span>
              {#if qrSvg}
                <div class="qr">{@html qrSvg}</div>
              {/if}
            </div>

            <form class="connect-form" onsubmit={handleConnect}>
              <label class="sr-only" for="sync-code-input">Other device code</label>
              <input
                id="sync-code-input"
                type="text"
                class="field code-input"
                placeholder="Device code"
                autocomplete="off"
                spellcheck="false"
                bind:value={peerCode}
              />
              <button
                type="submit"
                class="btn btn-primary"
                disabled={peerCode.trim().length < 4}
              >
                Connect
              </button>
            </form>
          </div>
        {:else if syncState.phase === 'done'}
          <div class="status-box">
            <p class="status-ok">Sync complete.</p>
            {#if syncState.summary}
              <p class="status tabular">
                {syncState.summary.recipesMerged} recipes · {syncState.summary.mealsMerged} meals · {syncState.summary.imagesMerged} photos updated
              </p>
            {/if}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => host(() => void loadCookbook())}
            >
              Sync Again
            </button>
          </div>
        {:else if syncState.phase === 'failed'}
          <div class="status-box">
            <p class="status-err">{syncState.error}</p>
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => host(() => void loadCookbook())}
            >
              Retry
            </button>
          </div>
        {:else}
          <p class="status">
            {#if syncState.phase === 'finding'}
              Looking for device…
            {:else if syncState.phase === 'connecting'}
              Connecting…
            {:else}
              Syncing cookbook…
            {/if}
          </p>
        {/if}
      </section>

      <hr class="divider" />

      <section class="sync-section" aria-label="File backup">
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
            <input
              type="file"
              accept=".recipebook,application/json"
              class="sr-only"
              disabled={importing}
              onchange={handleImport}
            />
          </label>
        </div>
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

  .pair-box {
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

  .connect-form {
    display: flex;
    gap: var(--space-2);
  }

  .code-input {
    flex: 1 1 0;
    min-inline-size: 0;
    font-family: var(--font-mono);
    text-transform: uppercase;
  }

  .code-input::placeholder {
    font-family: var(--font-body);
    text-transform: none;
  }

  .connect-form button {
    flex-shrink: 0;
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

  .divider {
    border: 0;
    border-block-start: 1px solid var(--border);
    margin: 0;
  }

  .backup-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
  }

  @container sync (inline-size < 14rem) {
    .connect-form {
      flex-direction: column;
    }

    .backup-actions {
      grid-template-columns: 1fr;
    }
  }
</style>
