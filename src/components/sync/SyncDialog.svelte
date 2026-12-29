<script lang="ts">
  /**
   * Compact tabbed Sync & Backup modal reusing Mize's left espresso mode rail.
   * Tab order: Device (default), Drive (when configured), File.
   * Uses modal-shell.css's shared footer on the Drive tab for Disconnect / Delete backup,
   * and Mize's shared ConfirmDialog for both Disconnect and Delete backup confirmations.
   */
  import { onDestroy, onMount, tick } from 'svelte';
  import '$components/ui/modal-shell.css';
  import ConfirmDialog from '$components/ui/ConfirmDialog.svelte';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import ModalModeRail, {
    type ModalRailItem,
  } from '$components/ui/ModalModeRail.svelte';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import {
    deleteGoogleDriveBackup,
    disconnectGoogleDrive,
    driveState,
    prepareGoogleSignIn,
  } from '$lib/sync/gdrive-session.svelte';
  import { syncState } from '$lib/sync/session.svelte';
  import SyncDevicePane from './SyncDevicePane.svelte';
  import SyncDriveFooter from './SyncDriveFooter.svelte';
  import SyncDrivePane from './SyncDrivePane.svelte';
  import SyncFilePane, { type FilePaneState } from './SyncFilePane.svelte';

  type SyncTab = 'device' | 'drive' | 'file';

  interface Props {
    open: boolean;
    initialCode?: string;
    onClose: () => void;
  }

  const { open, initialCode, onClose }: Props = $props();

  let activeTab = $state<SyncTab>('device');
  let offline = $state(typeof navigator !== 'undefined' && !navigator.onLine);
  let fileState = $state<FilePaneState>({ busy: false, error: '' });
  let politeAnnouncement = $state('');
  let prevDriveStatus = driveState.status;
  let disconnectConfirmOpen = $state(false);
  let deleteConfirmOpen = $state(false);
  let drivePane = $state<SyncDrivePane>();

  const onOnline = (): void => {
    offline = false;
  };
  const onOffline = (): void => {
    offline = true;
  };

  onMount(() => {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
    };
  });

  onDestroy(() => {
    fileState = { busy: false, error: '' };
  });

  // Always start on Device (first tab) each time the dialog opens
  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      activeTab = 'device';
      fileState = { busy: false, error: '' };
      disconnectConfirmOpen = false;
      deleteConfirmOpen = false;
    } else if (open && initialCode) {
      activeTab = 'device';
    } else if (!open) {
      disconnectConfirmOpen = false;
      deleteConfirmOpen = false;
    }
    wasOpen = open;
  });

  $effect(() => {
    if (activeTab !== 'drive' || !driveState.linked) {
      if (disconnectConfirmOpen) disconnectConfirmOpen = false;
      if (deleteConfirmOpen) deleteConfirmOpen = false;
    }
  });

  // Preload GIS lazily when the user visits the Drive tab
  $effect(() => {
    if (
      open &&
      activeTab === 'drive' &&
      driveState.configured &&
      !driveState.offline &&
      !driveState.gisReady &&
      !driveState.gisError
    ) {
      void prepareGoogleSignIn();
    }
  });

  $effect(() => {
    const current = driveState.status;
    if (
      current === 'syncing' ||
      current === 'deleting' ||
      current === 'disconnected'
    ) {
      politeAnnouncement = '';
    } else if (
      prevDriveStatus !== 'reconnect_needed' &&
      current === 'reconnect_needed'
    ) {
      politeAnnouncement = 'Google Drive session expired. Reconnect to sync.';
    } else if (prevDriveStatus === 'syncing' && current === 'connected') {
      if (driveState.lastSummary) {
        politeAnnouncement = `Google Drive synced. ${formatMergeSummary(driveState.lastSummary)}.`;
      } else if (driveState.lastSyncWasManual) {
        politeAnnouncement = 'Google Drive is up to date.';
      }
    }
    prevDriveStatus = current;
  });

  const railItems = $derived.by<ReadonlyArray<ModalRailItem<SyncTab>>>(() => {
    const items: ModalRailItem<SyncTab>[] = [
      { id: 'device', label: 'Device', icon: 'devices' },
    ];
    if (driveState.configured) {
      items.push({ id: 'drive', label: 'Drive', icon: 'cloud' });
    }
    items.push({ id: 'file', label: 'File', icon: 'upload-file' });
    return items;
  });

  const driveBusy = $derived(
    driveState.status === 'connecting' ||
      driveState.status === 'syncing' ||
      driveState.status === 'deleting',
  );
  const deviceBusy = $derived(
    syncState.phase === 'finding' ||
      syncState.phase === 'connecting' ||
      syncState.phase === 'syncing',
  );

  const isBusy = $derived(
    activeTab === 'drive'
      ? driveBusy
      : activeTab === 'device'
        ? deviceBusy
        : fileState.busy,
  );

  const progressRatio = $derived.by<number | null>(() => {
    if (
      activeTab === 'drive' &&
      (driveState.status === 'syncing' || driveState.status === 'deleting') &&
      typeof driveState.progress?.total === 'number' &&
      driveState.progress.total > 0
    ) {
      return Math.min(
        1,
        Math.max(
          0,
          (driveState.progress.completed ?? 0) / driveState.progress.total,
        ),
      );
    }
    return null;
  });

  const driveError = $derived(driveState.error || driveState.gisError);

  const deleteConfirmMessage = $derived(
    driveState.email
      ? `Permanently delete Mize's hidden backup in Google Drive (${driveState.email}) and disconnect? Your local cookbook stays on this device.`
      : `Permanently delete Mize's hidden backup in Google Drive and disconnect? Your local cookbook stays on this device.`,
  );

  async function handleConfirmDisconnect(): Promise<void> {
    disconnectConfirmOpen = false;
    await disconnectGoogleDrive();
    await tick();
    drivePane?.focusPrimary();
  }

  async function handleConfirmDeleteBackup(): Promise<void> {
    deleteConfirmOpen = false;
    const deleted = await deleteGoogleDriveBackup();
    if (deleted) {
      await tick();
      drivePane?.focusPrimary();
    }
  }
</script>

<Dialog {open} title="Sync & Backup" {onClose} wide>
  {#snippet body()}
    <div class="modal-rail-shell">
      <ModalModeRail
        items={railItems}
        activeId={activeTab}
        ariaLabel="Sync method"
        idPrefix="sync"
        onSelect={(tab) => (activeTab = tab)}
      />

      <div class="modal-rail-main">
        <div
          class={[
            'modal-progress-track is-top',
            isBusy && 'is-active',
            progressRatio !== null && 'is-determinate',
          ]}
          style={progressRatio !== null
            ? `--progress-ratio: ${progressRatio};`
            : undefined}
          aria-hidden="true"
        >
          <div class="modal-progress-bar"></div>
        </div>

        <p class="sr-only" role="status" aria-live="polite">
          {politeAnnouncement}
        </p>

        <div
          class="modal-pane-scroll"
          role="tabpanel"
          aria-labelledby={`sync-tab-${activeTab}`}
        >
          {#if activeTab === 'device'}
            <SyncDevicePane
              active={open && activeTab === 'device'}
              {initialCode}
              {offline}
            />
          {:else if activeTab === 'drive' && driveState.configured}
            <SyncDrivePane bind:this={drivePane} />
          {:else}
            <SyncFilePane onStateChange={(next) => (fileState = next)} />
          {/if}
        </div>

        {#if activeTab === 'drive' && driveState.configured}
          <SyncDriveFooter
            error={driveError}
            onRequestDisconnect={() => (disconnectConfirmOpen = true)}
            onRequestDeleteBackup={() => (deleteConfirmOpen = true)}
          />
        {:else if activeTab === 'file' && fileState.error}
          <div
            class="modal-error-toast is-bottom"
            role="alert"
            aria-live="assertive"
          >
            <Icon name="warning" size={15} />
            <span class="modal-error-text">{fileState.error}</span>
          </div>
        {/if}
      </div>
    </div>
  {/snippet}
</Dialog>

<ConfirmDialog
  open={open && disconnectConfirmOpen && driveState.linked}
  title="Disconnect Google Drive"
  message="Stop syncing with Google Drive on this device? Your local cookbook will stay on this device."
  confirmLabel="Disconnect"
  onConfirm={handleConfirmDisconnect}
  onCancel={() => (disconnectConfirmOpen = false)}
/>

<ConfirmDialog
  open={open && deleteConfirmOpen && driveState.linked}
  title="Delete Drive backup"
  message={deleteConfirmMessage}
  confirmLabel={driveState.status === 'reconnect_needed'
    ? 'Sign in & Delete'
    : 'Delete Backup'}
  onConfirm={handleConfirmDeleteBackup}
  onCancel={() => (deleteConfirmOpen = false)}
/>
