<script lang="ts">
  /**
   * Compact tabbed Sync & Backup modal reusing Mize's left espresso mode rail
   * and zero-shift shared footer status / error toast / progress bar pattern.
   */
  import { onDestroy, onMount, untrack } from 'svelte';
  import '$components/ui/modal-shell.css';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import ModalModeRail, {
    type ModalRailItem,
  } from '$components/ui/ModalModeRail.svelte';
  import {
    formatMergeSummary,
    formatRelativeSyncTime,
  } from '$lib/sync/format-summary';
  import {
    driveState,
    prepareGoogleSignIn,
  } from '$lib/sync/gdrive-session.svelte';
  import { syncState } from '$lib/sync/session.svelte';
  import SyncDevicePane from './SyncDevicePane.svelte';
  import SyncDrivePane from './SyncDrivePane.svelte';
  import SyncFilePane, { type FilePaneState } from './SyncFilePane.svelte';

  type SyncTab = 'drive' | 'device' | 'file';

  interface Props {
    open: boolean;
    initialCode?: string;
    onClose: () => void;
  }

  const { open, initialCode, onClose }: Props = $props();

  let activeTab = $state<SyncTab>(
    untrack(() =>
      initialCode || !driveState.configured ? 'device' : 'drive',
    ),
  );
  let offline = $state(typeof navigator !== 'undefined' && !navigator.onLine);
  let nowTick = $state(Date.now());
  let fileState = $state<FilePaneState>({ busy: false, status: '', error: '' });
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
    const interval = setInterval(() => {
      nowTick = Date.now();
    }, 60_000);
    return () => {
      clearInterval(interval);
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
    };
  });

  onDestroy(() => {
    fileState = { busy: false, status: '', error: '' };
  });

  // Select appropriate default tab each time the dialog opens
  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      activeTab = initialCode || !driveState.configured ? 'device' : 'drive';
      fileState = { busy: false, status: '', error: '' };
    } else if (open && initialCode) {
      activeTab = 'device';
    }
    wasOpen = open;
  });

  // Preload GIS script lazily when Sync modal is opened
  $effect(() => {
    if (
      open &&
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
    const items: ModalRailItem<SyncTab>[] = [];
    if (driveState.configured) {
      items.push({ id: 'drive', label: 'Drive', icon: 'cloud' });
    }
    items.push(
      { id: 'device', label: 'Device', icon: 'devices' },
      { id: 'file', label: 'File', icon: 'upload-file' },
    );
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

  const footerBusy = $derived(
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
        Math.max(0, (driveState.progress.completed ?? 0) / driveState.progress.total),
      );
    }
    return null;
  });

  const footerError = $derived.by(() => {
    if (activeTab === 'drive') return driveState.error || driveState.gisError;
    if (activeTab === 'device') {
      return syncState.phase === 'failed' ? syncState.error : '';
    }
    return fileState.error;
  });

  const footerStatus = $derived.by<{
    text: string;
    tone: 'muted' | 'busy' | 'ok' | 'warn';
  }>(() => {
    if (activeTab === 'drive') {
      if (driveState.status === 'connecting') {
        return { text: 'Connecting…', tone: 'busy' };
      }
      if (driveState.status === 'syncing') {
        if (
          typeof driveState.progress?.total === 'number' &&
          driveState.progress.total > 0
        ) {
          return {
            text: `Syncing photos (${driveState.progress.completed ?? 0}/${driveState.progress.total})…`,
            tone: 'busy',
          };
        }
        return { text: 'Syncing…', tone: 'busy' };
      }
      if (!driveState.linked) {
        if (driveState.offline) return { text: 'Offline', tone: 'muted' };
        if (!footerError && driveState.notice) {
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
      if (!footerError && driveState.notice) {
        return { text: driveState.notice, tone: 'muted' };
      }
      if (driveState.lastSyncedAt) {
        return {
          text: `Synced ${formatRelativeSyncTime(driveState.lastSyncedAt, nowTick)}`,
          tone: 'muted',
        };
      }
      return { text: '', tone: 'muted' };
    }

    if (activeTab === 'device') {
      if (offline) return { text: 'Offline', tone: 'muted' };
      if (syncState.phase === 'finding') {
        return { text: 'Looking for device…', tone: 'busy' };
      }
      if (syncState.phase === 'connecting') {
        return { text: 'Connecting…', tone: 'busy' };
      }
      if (syncState.phase === 'syncing') {
        return { text: 'Syncing cookbook…', tone: 'busy' };
      }
      if (syncState.phase === 'done') {
        return { text: 'Sync complete.', tone: 'ok' };
      }
      return { text: '', tone: 'muted' };
    }

    return {
      text: fileState.status,
      tone: fileState.busy ? 'busy' : fileState.status ? 'ok' : 'muted',
    };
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
        <p class="sr-only" role="status" aria-live="polite">
          {politeAnnouncement}
        </p>

        <div
          class="modal-pane-scroll"
          role="tabpanel"
          aria-labelledby={`sync-tab-${activeTab}`}
        >
          {#if activeTab === 'drive' && driveState.configured}
            <SyncDrivePane />
          {:else if activeTab === 'device'}
            <SyncDevicePane
              active={open && activeTab === 'device'}
              {initialCode}
              {offline}
            />
          {:else}
            <SyncFilePane onStateChange={(next) => (fileState = next)} />
          {/if}
        </div>

        <footer class="modal-footer">
          <div class="modal-footer-status">
            <div
              class={[
                'modal-status-inline',
                footerStatus.tone === 'busy' && 'is-busy',
                footerStatus.tone === 'ok' && 'is-ok',
                footerStatus.tone === 'warn' && 'is-warn',
              ]}
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              {#if footerStatus.text}
                <span class="modal-status-text tabular" title={footerStatus.text}>
                  {footerStatus.text}
                </span>
              {/if}
            </div>
          </div>

          {#if footerError}
            <div class="modal-error-toast" role="alert" aria-live="assertive">
              <Icon name="warning" size={15} />
              <span class="modal-error-text">{footerError}</span>
            </div>
          {/if}

          <div
            class={[
              'modal-progress-track',
              footerBusy && 'is-active',
              progressRatio !== null && 'is-determinate',
            ]}
            style={progressRatio !== null
              ? `--progress-ratio: ${progressRatio};`
              : undefined}
            aria-hidden="true"
          >
            <div class="modal-progress-bar"></div>
          </div>

          <div class="modal-footer-actions">
            <button
              type="button"
              class="btn btn-ghost btn-foot"
              onclick={onClose}
            >
              Close
            </button>
          </div>
        </footer>
      </div>
    </div>
  {/snippet}
</Dialog>
