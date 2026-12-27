<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import { formatCode, formatCodeInput, normalizeCode } from '$lib/sync/code';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import { renderQrSvg } from '$lib/sync/qr';
  import { connect, host, stop, syncState } from '$lib/sync/session.svelte';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    initialCode?: string;
    onSessionEnd?: () => void;
  }

  const { initialCode, onSessionEnd }: Props = $props();

  let headingEl = $state<HTMLHeadingElement>();
  let pairBtnEl = $state<HTMLButtonElement>();
  let cancelBtnEl = $state<HTMLButtonElement>();
  let peerCode = $state('');
  let offline = $state(typeof navigator !== 'undefined' && !navigator.onLine);
  let lastMode = $state<'host' | 'connect'>('host');
  let lastCode = $state('');
  let deepLinkActive = false;

  export function focusHeading(): void {
    if (!headingEl) return;
    headingEl.focus();
    suppressPointerFocusIfNeeded(headingEl);
  }

  function clearDeepLinkUrl(): void {
    if (!deepLinkActive) return;
    deepLinkActive = false;
    onSessionEnd?.();
    navigate('/sync', { replace: true });
  }

  function handleSynced(): void {
    void loadCookbook();
    clearDeepLinkUrl();
  }

  onMount(() => {
    const onOnline = (): void => {
      offline = false;
    };
    const onOffline = (): void => {
      offline = true;
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    if (initialCode) {
      deepLinkActive = true;
      peerCode = formatCode(initialCode);
      lastMode = 'connect';
      lastCode = initialCode;
      if (!offline) {
        void connect(initialCode, handleSynced);
      }
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  });

  onDestroy(() => {
    stop();
  });

  const shareLink = $derived(
    syncState.code && typeof window !== 'undefined'
      ? `${window.location.origin}${href(`/sync/${syncState.code}`)}`
      : '',
  );

  const qrSvg = $derived(shareLink ? renderQrSvg(shareLink) : '');
  const isActive = $derived(
    syncState.phase === 'waiting' ||
      syncState.phase === 'finding' ||
      syncState.phase === 'connecting' ||
      syncState.phase === 'syncing',
  );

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

  async function startHost(): Promise<void> {
    if (offline) return;
    lastMode = 'host';
    lastCode = '';
    void host(handleSynced);
    await tick();
    if (cancelBtnEl) {
      cancelBtnEl.focus();
      suppressPointerFocusIfNeeded(cancelBtnEl);
    }
  }

  async function handleConnect(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (offline || normalizeCode(peerCode).length < 4) return;
    lastMode = 'connect';
    lastCode = peerCode;
    void connect(peerCode, handleSynced);
    await tick();
    if (cancelBtnEl) {
      cancelBtnEl.focus();
      suppressPointerFocusIfNeeded(cancelBtnEl);
    }
  }

  async function handleCancel(): Promise<void> {
    stop();
    clearDeepLinkUrl();
    await tick();
    if (pairBtnEl) {
      pairBtnEl.focus();
      suppressPointerFocusIfNeeded(pairBtnEl);
    }
  }

  async function handleRetry(): Promise<void> {
    if (offline) return;
    if (lastMode === 'connect' && normalizeCode(peerCode || lastCode).length >= 4) {
      const target = peerCode || lastCode;
      lastCode = target;
      void connect(target, handleSynced);
    } else {
      lastMode = 'host';
      void host(handleSynced);
    }
    await tick();
    if (cancelBtnEl) {
      cancelBtnEl.focus();
      suppressPointerFocusIfNeeded(cancelBtnEl);
    }
  }

  $effect(() => {
    if (syncState.phase === 'failed' && deepLinkActive) {
      clearDeepLinkUrl();
    }
  });
</script>

<section class="sync-card device-card" aria-labelledby="device-sync-heading">
  <h2 id="device-sync-heading" bind:this={headingEl} tabindex="-1">
    Device Sync
  </h2>

  {#if syncState.phase === 'idle' || (syncState.phase === 'failed' && lastMode === 'connect')}
    <div class="device-idle">
      <button
        bind:this={pairBtnEl}
        type="button"
        class="btn btn-primary"
        disabled={offline}
        onclick={startHost}
      >
        <Icon name="devices" size={17} />
        <span>Pair Device</span>
      </button>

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
          disabled={offline}
          value={peerCode}
          oninput={handleCodeInput}
        />
        <button
          type="submit"
          class="btn"
          disabled={offline || normalizeCode(peerCode).length < 4}
        >
          Connect
        </button>
      </form>
    </div>
  {:else if syncState.phase === 'waiting'}
    <div class="pair-box">
      <div class="code-display">
        <span
          class="code-text tabular"
          aria-label={`Pairing code ${formatCode(syncState.code)}`}
        >
          {formatCode(syncState.code)}
        </span>
        {#if qrSvg}
          <div class="qr">{@html qrSvg}</div>
        {/if}
      </div>
      <div class="device-actions">
        <button
          bind:this={cancelBtnEl}
          type="button"
          class="btn btn-sm"
          onclick={handleCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  {:else if isActive}
    <div class="active-box">
      <progress class="progress-bar" aria-label="Syncing with device"></progress>
      <p class="sync-status-muted">
        {#if syncState.phase === 'finding'}
          Looking for device…
        {:else if syncState.phase === 'connecting'}
          Connecting…
        {:else}
          Syncing cookbook…
        {/if}
      </p>
      <div class="device-actions">
        <button
          bind:this={cancelBtnEl}
          type="button"
          class="btn btn-sm"
          onclick={handleCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  {:else if syncState.phase === 'done'}
    <div class="done-box">
      <p class="sync-status-ok">Sync complete.</p>
      {#if syncState.summary}
        <p class="sync-status-muted tabular">
          {formatMergeSummary(syncState.summary)}
        </p>
      {/if}
      <div class="device-actions">
        <a href={href('/')} class="btn btn-sm btn-primary">View Recipes</a>
        <button type="button" class="btn btn-sm" onclick={handleCancel}>
          Sync Again
        </button>
      </div>
    </div>
  {/if}

  <div class="sync-feedback-slot">
    <p class="sync-status-err" role="alert">
      {syncState.phase === 'failed' ? syncState.error : ''}
    </p>
    <p class="sync-status-muted">
      {offline && syncState.phase !== 'failed' ? 'Offline' : ''}
    </p>
  </div>

  {#if syncState.phase === 'failed'}
    <div class="device-actions">
      <button
        type="button"
        class="btn btn-sm btn-primary"
        aria-label="Retry device sync"
        disabled={offline}
        onclick={handleRetry}
      >
        Retry
      </button>
      <button type="button" class="btn btn-sm" onclick={handleCancel}>
        Cancel
      </button>
    </div>
  {/if}
</section>
