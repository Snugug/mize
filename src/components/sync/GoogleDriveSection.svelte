<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { href } from '$lib/state/router.svelte';
  import {
    formatMergeSummary,
    formatRelativeSyncTime,
  } from '$lib/sync/format-summary';
  import {
    connectGoogleDrive,
    disconnectGoogleDrive,
    driveState,
    prepareGoogleSignIn,
    reconnectGoogleDrive,
    syncGoogleDriveNow,
  } from '$lib/sync/gdrive-session.svelte';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';

  let primaryBtnEl = $state<HTMLButtonElement>();
  let disconnectOpen = $state(false);
  let focusPrimaryAfterDialogClose = false;
  let nowTick = $state(Date.now());
  let politeAnnouncement = $state('');
  let prevStatus = driveState.status;

  onMount(() => {
    const interval = setInterval(() => {
      nowTick = Date.now();
    }, 60_000);
    return () => clearInterval(interval);
  });

  onDestroy(() => {
    focusPrimaryAfterDialogClose = false;
  });

  $effect(() => {
    const current = driveState.status;
    if (current === 'syncing' || current === 'disconnected') {
      politeAnnouncement = '';
    } else if (prevStatus !== 'reconnect_needed' && current === 'reconnect_needed') {
      politeAnnouncement = 'Google Drive session expired. Reconnect to sync.';
    } else if (prevStatus === 'syncing' && current === 'connected') {
      if (driveState.lastSummary) {
        politeAnnouncement = `Google Drive synced. ${formatMergeSummary(driveState.lastSummary)}.`;
      } else if (driveState.lastSyncWasManual) {
        politeAnnouncement = 'Google Drive is up to date.';
      }
    }
    prevStatus = current;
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

  const hasPhotoProgress = $derived(
    driveState.status === 'syncing' &&
      typeof driveState.progress?.total === 'number' &&
      driveState.progress.total > 0,
  );

  const statusText = $derived.by(() => {
    if (!driveState.linked) {
      return driveState.offline ? 'Offline' : '';
    }
    if (driveState.status === 'reconnect_needed') {
      return driveState.offline ? 'Offline · session expired' : 'Session expired';
    }
    if (driveState.offline) {
      return driveState.hasPendingChanges
        ? 'Offline · changes pending'
        : 'Offline';
    }
    if (driveState.hasPendingChanges) return 'Changes pending';
    if (driveState.lastSyncedAt) {
      return `Synced ${formatRelativeSyncTime(driveState.lastSyncedAt, nowTick)}`;
    }
    return '';
  });

  const lastSyncedIso = $derived(
    driveState.lastSyncedAt
      ? new Date(driveState.lastSyncedAt).toISOString()
      : undefined,
  );

  const errorText = $derived(driveState.error || driveState.gisError);
  const noticeText = $derived(errorText ? '' : driveState.notice);

  function handlePrimaryClick(): void {
    if (primaryDisabled) return;
    politeAnnouncement = '';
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

  async function confirmDisconnect(): Promise<void> {
    focusPrimaryAfterDialogClose = true;
    await disconnectGoogleDrive();
    disconnectOpen = false;
  }

  async function handleDisconnectDialogClose(): Promise<void> {
    disconnectOpen = false;
    if (!focusPrimaryAfterDialogClose) return;
    focusPrimaryAfterDialogClose = false;
    await tick();
    if (primaryBtnEl) {
      primaryBtnEl.focus();
      suppressPointerFocusIfNeeded(primaryBtnEl);
    }
  }
</script>

<section class="sync-card drive-card" aria-labelledby="drive-heading">
  <div class="drive-tri-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>

  <div class="drive-inner">
    <div class="drive-head">
      <h2 id="drive-heading">Google Drive</h2>
      <span
        class="drive-account tabular"
        aria-hidden={!driveState.linked || undefined}
        title={driveState.linked && driveState.email ? driveState.email : undefined}
      >
        {driveState.linked ? driveState.email : ''}
      </span>
    </div>

    <div class="drive-actions">
      <button
        bind:this={primaryBtnEl}
        type="button"
        class={[
          'btn btn-primary',
          driveState.linked ? 'drive-primary-linked' : 'drive-primary-unlinked',
        ]}
        aria-disabled={primaryDisabled ? 'true' : undefined}
        aria-label={primaryAriaLabel}
        onclick={handlePrimaryClick}
      >
        <Icon name={primaryMode === 'connect' ? 'cloud' : 'sync'} size={17} />
        <span>{primaryLabel}</span>
      </button>

      {#if driveState.linked}
        <button
          type="button"
          class="btn btn-ghost disconnect-btn"
          onclick={() => (disconnectOpen = true)}
        >
          Disconnect
        </button>
      {/if}
    </div>

    <div class="sync-status-row">
      {#if driveState.status === 'syncing'}
        <progress
          class="progress-bar"
          aria-label="Syncing with Google Drive"
          value={hasPhotoProgress ? driveState.progress?.completed : undefined}
          max={hasPhotoProgress ? driveState.progress?.total : undefined}
        ></progress>
      {:else if driveState.status === 'connecting'}
        <progress
          class="progress-bar"
          aria-label="Connecting to Google Drive"
        ></progress>
      {:else if statusText}
        <span class="sync-status-muted sync-status-text">
          {#if lastSyncedIso && !driveState.offline && !driveState.hasPendingChanges && driveState.status !== 'reconnect_needed'}
            Synced <time datetime={lastSyncedIso}>{formatRelativeSyncTime(driveState.lastSyncedAt!, nowTick)}</time>
          {:else}
            {statusText}
          {/if}
        </span>
      {:else}
        <span></span>
      {/if}

      {#if driveState.linked && driveState.status === 'connected' && driveState.lastSummary}
        <a href={href('/')} class="btn btn-sm">View Recipes</a>
      {/if}
    </div>

    <div class="sync-feedback-slot">
      <p class="sync-status-err" role="alert">{errorText}</p>
      <p class="sync-status-muted" aria-live="polite" aria-atomic="true">
        {noticeText}
      </p>
    </div>

    <p class="sr-only" aria-live="polite" aria-atomic="true">
      {politeAnnouncement}
    </p>
  </div>
</section>

<Dialog
  open={disconnectOpen}
  title="Disconnect Google Drive?"
  onClose={handleDisconnectDialogClose}
>
  {#snippet body()}
    <div class="disconnect-body">
      {#if driveState.hasPendingChanges}
        <p class="sync-status-muted">Unsynced changes stay on this device.</p>
      {/if}
      <div class="disconnect-actions">
        <button
          type="button"
          class="btn"
          onclick={() => (disconnectOpen = false)}
        >
          Cancel
        </button>
        <button
          type="button"
          class="btn btn-danger"
          onclick={confirmDisconnect}
        >
          Disconnect
        </button>
      </div>
    </div>
  {/snippet}
</Dialog>
