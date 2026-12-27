<script lang="ts">
  /**
   * Compact tabbed Sync & Backup modal reusing Mize's left espresso mode rail.
   * Tab order: Device (default), Drive (when configured), File.
   * Uses the dialog header's Close button with no redundant footer bar.
   */
  import { onDestroy, onMount } from 'svelte';
  import '$components/ui/modal-shell.css';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import ModalModeRail, {
    type ModalRailItem,
  } from '$components/ui/ModalModeRail.svelte';
  import { formatMergeSummary } from '$lib/sync/format-summary';
  import {
    driveState,
    prepareGoogleSignIn,
  } from '$lib/sync/gdrive-session.svelte';
  import { syncState } from '$lib/sync/session.svelte';
  import SyncDevicePane from './SyncDevicePane.svelte';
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
    } else if (open && initialCode) {
      activeTab = 'device';
    }
    wasOpen = open;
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
    if (current === 'syncing' || current === 'disconnected') {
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
    driveState.status === 'connecting' || driveState.status === 'syncing',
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
      driveState.status === 'syncing' &&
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

  const overlayError = $derived.by(() => {
    if (activeTab === 'drive') return driveState.error || driveState.gisError;
    if (activeTab === 'file') return fileState.error;
    return '';
  });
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
            <SyncDrivePane />
          {:else}
            <SyncFilePane onStateChange={(next) => (fileState = next)} />
          {/if}
        </div>

        {#if overlayError}
          <div
            class="modal-error-toast is-bottom"
            role="alert"
            aria-live="assertive"
          >
            <Icon name="warning" size={15} />
            <span class="modal-error-text">{overlayError}</span>
          </div>
        {/if}
      </div>
    </div>
  {/snippet}
</Dialog>
