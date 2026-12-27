<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import { formatCode, formatCodeInput, normalizeCode } from '$lib/sync/code';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import { renderQrSvg } from '$lib/sync/qr';
  import {
    connect,
    host,
    stop,
    syncState,
    type SyncPhase,
  } from '$lib/sync/session.svelte';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    initialCode?: string;
  }

  const { initialCode }: Props = $props();

  let sectionEl = $state<HTMLElement>();
  let headingEl = $state<HTMLHeadingElement>();
  let pairBtnEl = $state<HTMLButtonElement>();
  let codeInputEl = $state<HTMLInputElement>();
  let cancelBtnEl = $state<HTMLButtonElement>();
  let retryBtnEl = $state<HTMLButtonElement>();
  let viewRecipesEl = $state<HTMLAnchorElement>();

  let peerCode = $state('');
  let offline = $state(typeof navigator !== 'undefined' && !navigator.onLine);
  let lastMode = $state<'host' | 'connect'>('host');
  let politeStatus = $state('');
  let deepLinkActive = false;
  let lastHandledCode = '';
  let prevPhase: SyncPhase = syncState.phase;

  export function focusHeading(): void {
    if (!headingEl) return;
    headingEl.focus();
    suppressPointerFocusIfNeeded(headingEl);
  }

  function focusSafely(el: HTMLElement | undefined): void {
    if (!el) return;
    el.focus();
    suppressPointerFocusIfNeeded(el);
  }

  function clearDeepLinkUrl(): void {
    if (!deepLinkActive) return;
    deepLinkActive = false;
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
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  });

  onDestroy(() => {
    stop();
  });

  $effect(() => {
    const incoming = initialCode?.trim() ?? '';
    if (!incoming || incoming === lastHandledCode) return;
    lastHandledCode = incoming;
    deepLinkActive = true;
    peerCode = formatCode(incoming);
    lastMode = 'connect';
    if (!offline) {
      void connect(incoming, handleSynced);
    }
  });

  $effect(() => {
    const phase = syncState.phase;
    if (phase === prevPhase) return;
    const wasFocusedInside = Boolean(
      sectionEl &&
        (sectionEl.contains(document.activeElement) ||
          document.activeElement === document.body),
    );
    const prev = prevPhase;
    prevPhase = phase;

    if (phase === 'waiting') politeStatus = 'Pairing code ready.';
    else if (phase === 'finding') politeStatus = 'Looking for device.';
    else if (phase === 'connecting') politeStatus = 'Connecting to device.';
    else if (phase === 'syncing') politeStatus = 'Syncing cookbook.';
    else if (phase === 'done') {
      politeStatus = syncState.summary
        ? `Device sync complete. ${formatMergeSummary(syncState.summary)}.`
        : 'Device sync complete.';
    } else if (phase === 'idle') {
      politeStatus = '';
    }

    if (phase === 'failed' && deepLinkActive) {
      clearDeepLinkUrl();
    }

    if (wasFocusedInside && prev !== 'idle') {
      void tick().then(() => {
        if (phase === 'done') focusSafely(viewRecipesEl ?? headingEl);
        else if (phase === 'failed') {
          focusSafely(lastMode === 'connect' ? codeInputEl : retryBtnEl);
        } else if (
          phase === 'waiting' ||
          phase === 'finding' ||
          phase === 'connecting' ||
          phase === 'syncing'
        ) {
          focusSafely(cancelBtnEl);
        } else {
          focusSafely(pairBtnEl);
        }
      });
    }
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
    void host(handleSynced);
    await tick();
    focusSafely(cancelBtnEl);
  }

  async function handleConnect(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (offline || normalizeCode(peerCode).length < 4) return;
    lastMode = 'connect';
    void connect(peerCode, handleSynced);
    await tick();
    focusSafely(cancelBtnEl);
  }

  async function handleCancel(): Promise<void> {
    stop();
    clearDeepLinkUrl();
    await tick();
    focusSafely(pairBtnEl);
  }

  async function handleRetryHost(): Promise<void> {
    if (offline) return;
    lastMode = 'host';
    void host(handleSynced);
    await tick();
    focusSafely(cancelBtnEl);
  }
</script>

<section
  bind:this={sectionEl}
  class="sync-card device-card"
  aria-labelledby="device-sync-heading"
>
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
          bind:this={codeInputEl}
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
  {:else if isActive}
    <div class="pair-box">
      {#if syncState.phase === 'waiting'}
        <div class="code-display">
          <p class="code-text tabular">
            <span class="sr-only">Pairing code </span>{formatCode(syncState.code)}
          </p>
          {#if qrSvg}
            <div class="qr">{@html qrSvg}</div>
          {/if}
        </div>
      {:else}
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
      {/if}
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
        <a
          bind:this={viewRecipesEl}
          href={href('/')}
          class="btn btn-sm btn-primary"
        >
          View Recipes
        </a>
        <button type="button" class="btn btn-sm" onclick={handleCancel}>
          Sync Again
        </button>
      </div>
    </div>
  {:else if syncState.phase === 'failed'}
    <div class="device-actions">
      <button
        bind:this={retryBtnEl}
        type="button"
        class="btn btn-sm btn-primary"
        aria-label="Retry device sync"
        disabled={offline}
        onclick={handleRetryHost}
      >
        Retry
      </button>
      <button type="button" class="btn btn-sm" onclick={handleCancel}>
        Cancel
      </button>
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

  <p class="sr-only" aria-live="polite" aria-atomic="true">
    {politeStatus}
  </p>
</section>
