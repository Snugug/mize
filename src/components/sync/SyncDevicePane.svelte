<script lang="ts">
  /**
   * Flat WebRTC peer-to-peer Device Sync pane for SyncDialog.
   * Only opens the signaling session while this tab is active; closes it on
   * tab switch or modal close so idle tabs open zero WebSockets.
   */
  import { onDestroy } from 'svelte';
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import { formatCode, formatCodeInput, normalizeCode } from '$lib/sync/code';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import { renderQrSvg } from '$lib/sync/qr';
  import { connect, host, stop, syncState } from '$lib/sync/session.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    active: boolean;
    initialCode?: string;
    offline: boolean;
  }

  const { active, initialCode, offline }: Props = $props();

  let peerCode = $state('');
  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  onDestroy(() => {
    if (copyTimer) clearTimeout(copyTimer);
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
  const formattedCode = $derived(
    syncState.code ? formatCode(syncState.code) : '',
  );
  const canConnect = $derived(normalizeCode(peerCode).length >= 4 && !offline);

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
    if (!canConnect) return;
    void connect(peerCode, () => void loadCookbook());
  }

  async function handleCopyCode(): Promise<void> {
    if (
      !formattedCode ||
      typeof navigator === 'undefined' ||
      !navigator.clipboard
    ) {
      return;
    }
    try {
      await navigator.clipboard.writeText(formattedCode);
      copied = true;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copied = false;
      }, 2000);
    } catch {
      // Clipboard write unavailable
    }
  }
</script>

<div class="device-pane">
  {#if offline}
    <div class="device-center">
      <Icon name="devices" size={30} />
      <p class="device-muted">Offline</p>
    </div>
  {:else if syncState.phase === 'waiting'}
    <div class="pair-layout">
      {#if qrSvg}
        <div class="qr" aria-label="Device pairing QR code">{@html qrSvg}</div>
      {/if}

      <div class="pair-controls">
        <div class="code-box">
          <span class="code-text tabular">{formattedCode}</span>
          <button
            type="button"
            class="btn btn-ghost btn-icon copy-btn"
            aria-label={copied ? 'Copied device code' : 'Copy device code'}
            title={copied ? 'Copied' : 'Copy code'}
            onclick={() => void handleCopyCode()}
          >
            <Icon name={copied ? 'check' : 'copy'} size={16} />
          </button>
        </div>

        <form class="connect-form" onsubmit={handleConnect}>
          <label class="sr-only" for="sync-code-input">Other device code</label>
          <input
            id="sync-code-input"
            type="text"
            class="field code-input"
            placeholder="Other device code"
            maxlength="9"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            value={peerCode}
            oninput={handleCodeInput}
          />
          <button type="submit" class="btn btn-primary" disabled={!canConnect}>
            Connect
          </button>
        </form>
      </div>
    </div>
  {:else if syncState.phase === 'done'}
    <div class="device-center">
      <p class="device-ok">Sync complete.</p>
      {#if syncState.summary}
        <p class="device-muted tabular">
          {formatMergeSummary(syncState.summary)}
        </p>
      {/if}
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => void host(() => void loadCookbook())}
      >
        Sync Again
      </button>
    </div>
  {:else if syncState.phase === 'failed'}
    <div class="device-center">
      <Icon name="devices" size={30} />
      <button
        type="button"
        class="btn btn-primary"
        onclick={() => void host(() => void loadCookbook())}
      >
        Retry
      </button>
    </div>
  {:else}
    <div class="device-center">
      <Icon name="devices" size={30} />
      <p class="device-muted">
        {#if syncState.phase === 'finding'}
          Looking for device…
        {:else if syncState.phase === 'connecting'}
          Connecting…
        {:else if syncState.phase === 'syncing'}
          Syncing cookbook…
        {:else}
          Preparing pairing code…
        {/if}
      </p>
    </div>
  {/if}
</div>

<style>
  .device-pane {
    container-type: inline-size;
    flex: 1 1 auto;
    min-block-size: 0;
    display: flex;
    flex-direction: column;
    justify-content: safe center;
  }

  .device-center {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    text-align: center;
    color: var(--ink-muted);
  }

  .device-muted {
    color: var(--ink-muted);
    font-size: 0.9rem;
  }

  .device-ok {
    color: var(--accent);
    font-weight: var(--font-body-bold-weight);
    font-size: 0.98rem;
  }

  .pair-layout {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--space-4);
    align-items: center;
  }

  .qr {
    inline-size: 8.75rem;
    block-size: 8.75rem;
    padding: 0.35rem;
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

  .pair-controls {
    display: grid;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .code-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 0.35rem 0.35rem 0.35rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
  }

  .code-text {
    font-family: var(--font-mono);
    font-size: clamp(1.05rem, 4.5cqi, 1.35rem);
    font-weight: 700;
    letter-spacing: 0.12em;
    color: var(--ink);
  }

  .copy-btn {
    min-inline-size: 2.2rem;
    min-block-size: 2.2rem;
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

  @container (inline-size < 22rem) {
    .pair-layout {
      grid-template-columns: 1fr;
      justify-items: center;
      gap: var(--space-3);
    }

    .qr {
      inline-size: 7.5rem;
      block-size: 7.5rem;
    }

    .pair-controls {
      inline-size: 100%;
    }
  }

  @container (inline-size < 14rem) {
    .connect-form {
      flex-direction: column;
    }
  }
</style>
