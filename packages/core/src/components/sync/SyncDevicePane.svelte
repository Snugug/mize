<script lang="ts">
  /**
   * Peer-to-peer Device Sync pane for SyncDialog, preserving the original
   * centered code/QR + connect form layout from main. Opens signaling only
   * while this tab is active and stops cleanly on tab switch or close.
   * On native builds, formats QR links with `VITE_PUBLIC_ORIGIN || 'https://mize.place'`
   * and exposes an in-app native QR scanner button.
   */
  import { onDestroy } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import { isNativeBridgeAvailable } from '$lib/platform/bridge';
  import {
    FEATURE_NATIVE_QR_SCANNER,
    IS_NATIVE,
    isFeatureEnabled,
  } from '$lib/platform/features';
  import { getNativeErrorCode, nativeRpc } from '$lib/platform/native-rpc';
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { href, parseSyncDeepLink } from '$lib/state/router.svelte';
  import { safeDecodeURIComponent } from '$lib/state/routes';
  import {
    formatCode,
    formatCodeInput,
    isValidSyncCode,
    normalizeCode,
    SYNC_CODE_LENGTH,
  } from '$lib/sync/code';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import { renderQrSvg } from '$lib/sync/qr';
  import { connect, host, stop, syncState } from '$lib/sync/session.svelte';

  const DEFAULT_PUBLIC_ORIGIN = 'https://mize.place';
  const ACCEPTED_QR_HOSTS = new Set([
    'mize.place',
    'www.mize.place',
    'mize.app',
    'www.mize.app',
  ]);

  interface Props {
    active: boolean;
    initialCode?: string;
    offline: boolean;
  }

  const { active, initialCode, offline }: Props = $props();

  let peerCode = $state('');
  let pendingExternalCode = $state('');
  let scanningQr = $state(false);
  let scanError = $state('');
  let lastAppliedInitialCode: string | undefined;

  onDestroy(() => {
    stop();
  });

  $effect(() => {
    if (!active || offline) {
      stop();
      pendingExternalCode = '';
      lastAppliedInitialCode = undefined;
      return;
    }
    if (initialCode && initialCode !== lastAppliedInitialCode) {
      lastAppliedInitialCode = initialCode;
      const normalized = normalizeCode(initialCode).slice(0, SYNC_CODE_LENGTH);
      peerCode = formatCode(normalized);
      pendingExternalCode = peerCode || initialCode;
      scanError =
        isValidSyncCode(normalized)
          ? ''
          : 'This sync link does not contain a valid 8-character sync code.';
      // Never auto-connect on deep link: require an explicit user click on "Connect & Sync".
      if (syncState.phase !== 'idle') {
        stop();
      }
    } else if (
      !initialCode &&
      !pendingExternalCode &&
      syncState.phase === 'idle'
    ) {
      void host(() => void loadCookbook());
    }
  });

  function resolvePublicOrigin(): string {
    const configured = (import.meta.env.VITE_PUBLIC_ORIGIN ?? '').trim();
    return (configured || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, '');
  }

  function isBundledNativeOrigin(): boolean {
    if (IS_NATIVE || isNativeBridgeAvailable()) return true;
    if (typeof window === 'undefined') return false;
    return (
      window.location.protocol === 'mize-app:' ||
      window.location.origin === 'https://appassets.androidplatform.net'
    );
  }

  const shareLink = $derived.by(() => {
    if (!syncState.code) return '';
    if (isBundledNativeOrigin()) {
      return `${resolvePublicOrigin()}/sync/${syncState.code}`;
    }
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}${href(`/sync/${syncState.code}`)}`;
  });

  const qrSvg = $derived(shareLink ? renderQrSvg(shareLink) : '');

  const canScanQr = $derived(
    FEATURE_NATIVE_QR_SCANNER &&
      isFeatureEnabled('nativeQrScanner') &&
      isNativeBridgeAvailable(),
  );

  const canSubmitCode = $derived(isValidSyncCode(peerCode));

  function extractScannedSyncCode(result: {
    code?: string;
    url?: string;
  }): string | null {
    if (result.code) {
      const normalized = normalizeCode(result.code);
      if (isValidSyncCode(normalized)) return normalized;
    }
    if (result.url) {
      try {
        const parsed = new URL(result.url);
        if (
          parsed.protocol === 'https:' &&
          ACCEPTED_QR_HOSTS.has(parsed.hostname.toLowerCase())
        ) {
          const fromPath = parseSyncDeepLink(parsed.pathname);
          if (fromPath) {
            const normalized = normalizeCode(fromPath);
            if (isValidSyncCode(normalized)) return normalized;
          }
        }
        if (parsed.protocol === 'mize:' && parsed.hostname === 'sync') {
          const seg = parsed.pathname.split('/').filter(Boolean)[0];
          const decoded = seg ? safeDecodeURIComponent(seg) : null;
          if (decoded) {
            const normalized = normalizeCode(decoded);
            if (isValidSyncCode(normalized)) return normalized;
          }
        }
      } catch {
        const normalized = normalizeCode(result.url);
        if (isValidSyncCode(normalized)) return normalized;
      }
    }
    return null;
  }

  async function handleScanQr(): Promise<void> {
    if (!canScanQr || scanningQr) return;
    scanningQr = true;
    scanError = '';
    try {
      const res = await nativeRpc('qr.scanSyncCode', {});
      if (res.cancelled) return;
      const code = extractScannedSyncCode(res);
      if (!code) {
        scanError = 'Could not read a valid 8-character Mize sync code from that QR code.';
        return;
      }
      // Never auto-connect after QR scan: prefill and require explicit user confirmation.
      const formatted = formatCode(code);
      peerCode = formatted;
      pendingExternalCode = formatted;
      stop();
    } catch (err) {
      if (getNativeErrorCode(err) === 'PERMISSION_DENIED') {
        scanError = 'Camera permission is required to scan a QR code.';
      } else {
        scanError = 'Could not open QR code scanner.';
      }
    } finally {
      scanningQr = false;
    }
  }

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
    scanError = '';
    input.value = value;
    input.setSelectionRange(caret, caret);
  }

  function handleConnect(e: SubmitEvent): void {
    e.preventDefault();
    if (!isValidSyncCode(peerCode)) return;
    pendingExternalCode = '';
    scanError = '';
    void connect(peerCode, () => void loadCookbook());
  }

  function handleCancelExternalCode(): void {
    pendingExternalCode = '';
    peerCode = '';
    scanError = '';
    void host(() => void loadCookbook());
  }
</script>

<section class="sync-section" aria-live="polite" aria-label="Device sync">
  {#if offline}
    <p class="status">Offline</p>
  {:else if pendingExternalCode && syncState.phase === 'idle'}
    <div class="pair-box" role="region" aria-label="Confirm device sync">
      <div class="confirm-banner" role="alert">
        <Icon name="warning" size={18} />
        <p>
          Connecting to <strong class="tabular">{peerCode || pendingExternalCode}</strong>
          will share your entire cookbook and merge changes from the other device into
          yours. Only connect with a device you trust.
        </p>
      </div>

      <form class="connect-form" onsubmit={handleConnect}>
        <label class="sr-only" for="sync-code-input">Other device code</label>
        <input
          id="sync-code-input"
          type="text"
          class="field code-input"
          placeholder="XXXX-XXXX"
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
          disabled={!canSubmitCode}
        >
          Connect &amp; Sync
        </button>
      </form>

      <button
        type="button"
        class="btn btn-sm cancel-confirm-btn"
        onclick={handleCancelExternalCode}
      >
        Show my sync code instead
      </button>

      {#if scanError}
        <p class="status-err" role="alert">{scanError}</p>
      {/if}
    </div>
  {:else if syncState.phase === 'waiting'}
    <div class="pair-box">
      <div class="code-display">
        <span class="code-text tabular">{formatCode(syncState.code)}</span>
        {#if qrSvg}
          <div class="qr">{@html qrSvg}</div>
        {/if}
      </div>

      {#if canScanQr}
        <button
          type="button"
          class="btn scan-qr-btn"
          disabled={scanningQr}
          onclick={() => void handleScanQr()}
        >
          <Icon name="scan" size={17} />
          <span>{scanningQr ? 'Scanning…' : 'Scan QR Code'}</span>
        </button>
      {/if}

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
          disabled={!canSubmitCode}
        >
          Connect &amp; Sync
        </button>
      </form>

      {#if scanError}
        <p class="status-err" role="alert">{scanError}</p>
      {/if}
    </div>
  {:else if syncState.phase === 'done'}
    <div class="status-box">
      <p class="status-ok">Sync complete.</p>
      {#if syncState.summary}
        <p class="status tabular">
          {formatMergeSummary(syncState.summary)}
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
      {#if syncState.phase === 'idle'}
        Starting sync…
      {:else if syncState.phase === 'finding'}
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
    flex: 1 0 auto;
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

  .confirm-banner {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
    color: var(--ink);
    font-size: 0.88rem;
    line-height: 1.45;
  }

  .confirm-banner p {
    margin: 0;
  }

  .confirm-banner :global(.icon) {
    flex-shrink: 0;
    color: var(--accent);
    margin-block-start: 0.1rem;
  }

  .cancel-confirm-btn {
    justify-self: start;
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

  .scan-qr-btn {
    inline-size: 100%;
    min-block-size: 2.6rem;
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
