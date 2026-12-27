<script lang="ts">
  /**
   * Flat, fixed-geometry Google Drive pane for SyncDialog.
   * Every row reserves constant dimensions so transitioning between disconnected,
   * connecting, connected, syncing, expired, error, and disconnect-confirm states
   * produces zero layout shift.
   */
  import { tick } from 'svelte';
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
  <div class={['drive-icon', driveState.linked && 'is-linked']} aria-hidden="true">
    <Icon name="cloud" size={32} />
  </div>

  <p
    class="drive-identity tabular"
    title={driveState.linked && driveState.email ? driveState.email : undefined}
  >
    {driveState.linked && driveState.email ? driveState.email : 'Google Drive'}
  </p>

  <button
    bind:this={primaryBtnEl}
    type="button"
    class="btn btn-primary drive-primary-btn"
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

  .drive-icon {
    block-size: 2rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--ink-muted);
    transition: color 120ms ease;
  }

  .drive-icon.is-linked {
    color: var(--accent);
  }

  .drive-identity {
    inline-size: min(100%, 22rem);
    block-size: 1.5rem;
    line-height: 1.5rem;
    font-size: 0.96rem;
    font-weight: var(--font-body-bold-weight);
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
