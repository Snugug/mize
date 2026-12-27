<script lang="ts">
  /**
   * Peer-to-peer Device Sync pane for SyncDialog, preserving the original
   * centered code/QR + connect form layout from main. Opens signaling only
   * while this tab is active and stops cleanly on tab switch or close.
   */
  import { onDestroy } from 'svelte';
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import { formatCode, formatCodeInput, normalizeCode } from '$lib/sync/code';
  import { renderQrSvg } from '$lib/sync/qr';
  import { connect, host, stop, syncState } from '$lib/sync/session.svelte';

  interface Props {
    active: boolean;
    initialCode?: string;
    offline: boolean;
  }

  const { active, initialCode, offline }: Props = $props();

  let peerCode = $state('');

  onDestroy(() => {
    stop();
  });

  $effect(() => {
    if (!active || offline) {
      stop();
      return;
    }
    if (initialCode) {
      peerCode = formatCode(initialCode);
      void connect(initialCode, () => void loadCookbook());
    } else if (syncState.phase === 'idle') {
      void host(() => void loadCookbook());
    }
  });

  const shareLink = $derived(
    syncState.code && typeof window !== 'undefined'
      ? `${window.location.origin}${href(`/sync/${syncState.code}`)}`
      : '',
  );

  const qrSvg = $derived(shareLink ? renderQrSvg(shareLink) : '');

  function handleCodeInput(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    const isDeleting =
      'inputType' in e &&
      typeof (e as InputEvent).inputType === 'string' &&
      (e as InputEvent).inputType.startsWith('delete');
    const { value, caret } = formatCodeInput(
      input.value,
      input.selectionStart,
      isDeleting,
    );
    peerCode = value;
    input.value = value;
    input.setSelectionRange(caret, caret);
  }

  function handleConnect(e: SubmitEvent): void {
    e.preventDefault();
    if (normalizeCode(peerCode).length < 4) return;
    void connect(peerCode, () => void loadCookbook());
  }
</script>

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
          maxlength="9"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          value={peerCode}
          oninput={handleCodeInput}
        />
        <button
          type="submit"
          class="btn btn-primary"
          disabled={normalizeCode(peerCode).length < 4}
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
          {syncState.summary.recipesMerged} recipes · {syncState.summary.mealsMerged} meals · {syncState.summary.imagesMerged} photos{#if syncState.summary.groceryMerged}{' '}· grocery list{/if} updated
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

<style>
  .sync-section {
    container: sync / inline-size;
    flex: 1 1 auto;
    min-block-size: 0;
    display: grid;
    align-content: safe center;
    gap: var(--space-3);
  }

  .pair-box {
    display: grid;
    gap: var(--space-3);
    inline-size: min(100%, 24rem);
    margin-inline: auto;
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

  @container sync (inline-size < 14rem) {
    .connect-form {
      flex-direction: column;
    }
  }
</style>
