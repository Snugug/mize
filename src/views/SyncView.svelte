<script lang="ts">
  /**
   * Dedicated Sync & Backup page (/sync and /sync/:code): hosts Google Drive
   * backup & auto-sync, on-demand WebRTC Device Sync, and .recipebook File Backup.
   */
  import { onMount, untrack } from 'svelte';
  import '$styles/progress.css';
  import '$components/sync/sync-cards.css';
  import {
    driveState,
    prepareGoogleSignIn,
  } from '$lib/sync/gdrive-session.svelte';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';
  import DeviceSyncSection from '$components/sync/DeviceSyncSection.svelte';
  import FileBackupSection from '$components/sync/FileBackupSection.svelte';
  import GoogleDriveSection from '$components/sync/GoogleDriveSection.svelte';

  interface Props {
    initialCode?: string;
  }

  const { initialCode }: Props = $props();

  // Snapshot deep-link ordering once so replacing /sync/:code with /sync never unmounts DeviceSyncSection
  const startedFromDeepLink = untrack(() => Boolean(initialCode));
  const deepLinkCode = untrack(() => initialCode);

  let pageHeadingEl = $state<HTMLHeadingElement>();
  let deviceSectionRef = $state<ReturnType<typeof DeviceSyncSection>>();

  const hasFeatured = $derived(startedFromDeepLink || driveState.configured);

  $effect(() => {
    if (
      driveState.configured &&
      !driveState.offline &&
      !driveState.gisReady &&
      !driveState.gisError
    ) {
      void prepareGoogleSignIn();
    }
  });

  onMount(() => {
    const focusTarget = (): void => {
      if (startedFromDeepLink && deviceSectionRef) {
        deviceSectionRef.focusHeading();
      } else if (pageHeadingEl) {
        pageHeadingEl.focus();
        suppressPointerFocusIfNeeded(pageHeadingEl);
      }
    };

    const drawer = document.getElementById(
      'mobile-nav-drawer',
    ) as HTMLDialogElement | null;
    if (drawer?.open) {
      drawer.addEventListener('close', focusTarget, { once: true });
      return () => drawer.removeEventListener('close', focusTarget);
    }

    focusTarget();
    return undefined;
  });
</script>

<section class="sync-page" aria-labelledby="sync-page-title">
  <header class="head">
    <h1 id="sync-page-title" bind:this={pageHeadingEl} tabindex="-1">
      Sync &amp; Backup
    </h1>
  </header>

  <div class={['sync-grid', hasFeatured && 'has-featured']}>
    {#if startedFromDeepLink}
      <DeviceSyncSection
        bind:this={deviceSectionRef}
        initialCode={deepLinkCode}
      />
      {#if driveState.configured}
        <GoogleDriveSection />
      {/if}
      <FileBackupSection />
    {:else}
      {#if driveState.configured}
        <GoogleDriveSection />
      {/if}
      <DeviceSyncSection bind:this={deviceSectionRef} />
      <FileBackupSection />
    {/if}
  </div>
</section>

<style>
  .sync-page {
    display: grid;
    gap: var(--space-4);
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding-block-end: var(--space-3);
    border-block-end: 2px solid var(--border-strong);
  }

  .head h1 {
    font-size: clamp(1.8rem, 3.4vw, 2.5rem);
  }

  .head h1:focus-visible {
    outline: var(--focus-ring);
    outline-offset: var(--focus-offset);
  }

  .sync-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-4);
    align-items: start;
    max-inline-size: 56rem;
    inline-size: 100%;
  }

  .sync-grid.has-featured > :global(:first-child) {
    grid-column: 1 / -1;
  }

  @media (max-width: 48rem) {
    .sync-grid {
      grid-template-columns: 1fr;
    }

    .sync-grid.has-featured > :global(:first-child) {
      grid-column: auto;
    }
  }
</style>
