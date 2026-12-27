<script lang="ts">
  /**
   * Minimal, fixed-geometry Google Drive pane for SyncDialog.
   * No decorative icon-over-title-over-button stack: the Drive rail tab already
   * identifies Google Drive. Reserved constant-height slots guarantee 0px shift
   * across disconnected, connecting, connected, syncing, expired, and disconnect states.
   */
  import { onMount, tick } from 'svelte';
  import { formatRelativeSyncTime } from '$lib/sync/format-summary';
  import {
    connectGoogleDrive,
    disconnectGoogleDrive,
    driveState,
    prepareGoogleSignIn,
    reconnectGoogleDrive,
    syncGoogleDriveNow,
  } from '$lib/sync/gdrive-session.svelte';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';
  import Icon from '$components/ui/Icon.svelte';

  let primaryBtnEl = $state<HTMLButtonElement>();
  let cancelDisconnectBtnEl = $state<HTMLButtonElement>();
  let confirmingDisconnect = $state(false);
  let nowTick = $state(Date.now());

  onMount(() => {
    const interval = setInterval(() => {
      nowTick = Date.now();
    }, 60_000);
    return () => clearInterval(interval);
  });

  const isBusy = $derived(
    driveState.status === 'connecting' || driveState.status === 'syncing',
  );

  const primaryMode = $derived.by(() => {
    if (!driveState.linked) {
      return driveState.gisError ? 'retry-gis' : 'connect';
    }
    if (driveState.status === 'reconnect_needed') {
      return driveState.gisError ? 'retry-gis' : 'reconnect';
    }
    if (driveState.status === 'error') return 'retry-sync';
    return 'sync';
  });

  const primaryDisabled = $derived.by(() => {
    if (driveState.offline || isBusy) return true;
    if (primaryMode === 'connect' || primaryMode === 'reconnect') {
      return !driveState.gisReady;
    }
    return false;
  });

  const primaryLabel = $derived.by(() => {
    if (driveState.status === 'connecting') return 'Connecting…';
    if (driveState.status === 'syncing') return 'Syncing…';
    switch (primaryMode) {
      case 'connect':
        return 'Connect Google Drive';
      case 'reconnect':
        return 'Reconnect';
      case 'retry-gis':
      case 'retry-sync':
        return 'Retry';
      default:
        return 'Sync Now';
    }
  });

  const primaryAriaLabel = $derived.by(() => {
    if (driveState.status === 'connecting') return 'Connecting to Google Drive';
    if (driveState.status === 'syncing') return 'Syncing with Google Drive';
    switch (primaryMode) {
      case 'reconnect':
        return 'Reconnect Google Drive';
      case 'retry-gis':
        return 'Retry loading Google sign-in';
      case 'retry-sync':
        return 'Retry Google Drive sync';
      case 'sync':
        return 'Sync now with Google Drive';
      default:
        return undefined;
    }
  });

  const hasError = $derived(Boolean(driveState.error || driveState.gisError));

  const statusInfo = $derived.by<{
    text: string;
    tone: 'muted' | 'warn';
  }>(() => {
    if (driveState.status === 'connecting') {
      return { text: '', tone: 'muted' };
    }
    if (driveState.status === 'syncing') {
      if (
        typeof driveState.progress?.total === 'number' &&
        driveState.progress.total > 0
      ) {
        return {
          text: `${driveState.progress.completed ?? 0}/${driveState.progress.total} photos`,
          tone: 'muted',
        };
      }
      return { text: '', tone: 'muted' };
    }
    if (!driveState.linked) {
      if (driveState.offline) return { text: 'Offline', tone: 'muted' };
      if (!hasError && driveState.notice) {
        return { text: driveState.notice, tone: 'muted' };
      }
      return { text: '', tone: 'muted' };
    }
    if (driveState.status === 'reconnect_needed') {
      return {
        text: driveState.offline ? 'Offline · session expired' : 'Session expired',
        tone: 'warn',
      };
    }
    if (driveState.offline) {
      return {
        text: driveState.hasPendingChanges
          ? 'Offline · changes pending'
          : 'Offline',
        tone: 'muted',
      };
    }
    if (driveState.hasPendingChanges) {
      return { text: 'Changes pending', tone: 'muted' };
    }
    if (!hasError && driveState.notice) {
      return { text: driveState.notice, tone: 'muted' };
    }
    if (driveState.lastSyncedAt) {
      return {
        text: `Synced ${formatRelativeSyncTime(driveState.lastSyncedAt, nowTick)}`,
        tone: 'muted',
      };
    }
    return { text: '', tone: 'muted' };
  });

  $effect(() => {
    if (!driveState.linked && confirmingDisconnect) {
      confirmingDisconnect = false;
    }
  });

  function handlePrimaryClick(): void {
    if (primaryDisabled) return;
    confirmingDisconnect = false;
    if (primaryMode === 'connect') {
      void connectGoogleDrive();
    } else if (primaryMode === 'reconnect') {
      void reconnectGoogleDrive();
    } else if (primaryMode === 'retry-gis') {
      void prepareGoogleSignIn();
    } else {
      void syncGoogleDriveNow({ background: false, force: true });
    }
  }

  async function openDisconnectConfirm(): Promise<void> {
    confirmingDisconnect = true;
    await tick();
    if (cancelDisconnectBtnEl) {
      cancelDisconnectBtnEl.focus();
      suppressPointerFocusIfNeeded(cancelDisconnectBtnEl);
    }
  }

  async function cancelDisconnect(): Promise<void> {
    confirmingDisconnect = false;
    await tick();
    if (primaryBtnEl) {
      primaryBtnEl.focus();
      suppressPointerFocusIfNeeded(primaryBtnEl);
    }
  }

  async function confirmDisconnect(): Promise<void> {
    confirmingDisconnect = false;
    await disconnectGoogleDrive();
    await tick();
    if (primaryBtnEl) {
      primaryBtnEl.focus();
      suppressPointerFocusIfNeeded(primaryBtnEl);
    }
  }
</script>

<div class="drive-pane">
  <div class="drive-meta">
    <p
      class="drive-account tabular"
      title={driveState.linked && driveState.email ? driveState.email : undefined}
    >
      {driveState.linked ? driveState.email : ''}
    </p>
    <p
      class={['drive-status tabular', statusInfo.tone === 'warn' && 'is-warn']}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {statusInfo.text}
    </p>
  </div>

  <button
    bind:this={primaryBtnEl}
    type="button"
    class={[
      'btn btn-primary drive-primary-btn',
      driveState.status === 'syncing' && 'is-syncing',
    ]}
    aria-disabled={primaryDisabled ? 'true' : undefined}
    aria-label={primaryAriaLabel}
    onclick={handlePrimaryClick}
  >
    <Icon name={primaryMode === 'connect' ? 'cloud' : 'sync'} size={17} />
    <span>{primaryLabel}</span>
  </button>

  <div class="drive-secondary-slot">
    {#if driveState.linked}
      {#if confirmingDisconnect}
        <button
          bind:this={cancelDisconnectBtnEl}
          type="button"
          class="btn btn-sm"
          onclick={() => void cancelDisconnect()}
        >
          Cancel
        </button>
        <button
          type="button"
          class="btn btn-danger btn-sm"
          onclick={() => void confirmDisconnect()}
        >
          Disconnect
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-ghost btn-sm disconnect-trigger"
          aria-disabled={isBusy ? 'true' : undefined}
          onclick={() => {
            if (!isBusy) void openDisconnectConfirm();
          }}
        >
          Disconnect
        </button>
      {/if}
    {/if}
  </div>
</div>

<style>
  .drive-pane {
    flex: 1 1 auto;
    min-block-size: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    gap: var(--space-3);
    text-align: center;
  }

  .drive-meta {
    inline-size: min(100%, 22rem);
    display: grid;
    gap: 0.15rem;
    justify-items: center;
  }

  .drive-account {
    inline-size: 100%;
    block-size: 1.45rem;
    line-height: 1.45rem;
    font-size: 0.94rem;
    font-weight: var(--font-body-bold-weight);
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .drive-status {
    inline-size: 100%;
    block-size: 1.3rem;
    line-height: 1.3rem;
    font-size: 0.84rem;
    color: var(--ink-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .drive-status.is-warn {
    color: var(--danger);
    font-weight: var(--font-body-bold-weight);
  }

  .drive-primary-btn {
    inline-size: min(100%, 14rem);
    block-size: 2.6rem;
    min-block-size: 2.6rem;
  }

  .drive-secondary-slot {
    block-size: 2.4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
  }

  .disconnect-trigger {
    color: var(--ink-muted);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .drive-primary-btn {
      block-size: 2.75rem;
      min-block-size: 2.75rem;
    }

    .drive-secondary-slot {
      block-size: 2.75rem;
    }
  }
</style>
