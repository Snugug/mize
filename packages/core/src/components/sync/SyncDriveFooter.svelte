<script lang="ts">
  /**
   * Fixed-height Google Drive footer reusing modal-shell.css (.modal-footer / .btn-foot).
   * Delegates both Disconnect and Delete backup confirmations to Mize's shared ConfirmDialog.
   */
  import Icon from '$components/ui/Icon.svelte';
  import { driveState } from '$lib/sync/gdrive-session.svelte';

  interface Props {
    error?: string;
    onRequestDisconnect: () => void;
    onRequestDeleteBackup: () => void;
  }

  const {
    error = '',
    onRequestDisconnect,
    onRequestDeleteBackup,
  }: Props = $props();

  const isBusy = $derived(
    driveState.status === 'connecting' ||
      driveState.status === 'syncing' ||
      driveState.status === 'deleting',
  );

  const deleteDisabled = $derived(
    driveState.offline ||
      isBusy ||
      (driveState.status === 'reconnect_needed' && !driveState.gisReady),
  );
</script>

<footer class={['modal-footer', !driveState.linked && 'is-empty']}>
  {#if driveState.linked}
    <button
      type="button"
      class="btn btn-ghost btn-foot disconnect-trigger"
      aria-disabled={isBusy ? 'true' : undefined}
      onclick={() => {
        if (!isBusy) onRequestDisconnect();
      }}
    >
      Disconnect
    </button>

    <button
      type="button"
      class="btn btn-ghost btn-foot delete-backup-trigger"
      aria-disabled={deleteDisabled ? 'true' : undefined}
      onclick={() => {
        if (!deleteDisabled) onRequestDeleteBackup();
      }}
    >
      <Icon name="trash" size={15} />
      <span>Delete backup</span>
    </button>
  {/if}

  {#if error}
    <div class="modal-error-toast" role="alert" aria-live="assertive">
      <Icon name="warning" size={15} />
      <span class="modal-error-text">{error}</span>
    </div>
  {/if}
</footer>

<style>
  .disconnect-trigger {
    color: var(--ink-muted);
  }

  .delete-backup-trigger {
    color: var(--danger);
  }

  .delete-backup-trigger:hover:not([aria-disabled='true']) {
    border-color: var(--danger);
    color: var(--danger);
    background: var(--danger-soft);
  }
</style>
