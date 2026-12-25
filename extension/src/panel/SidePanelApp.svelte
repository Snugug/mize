<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import ActionFooter from './components/ActionFooter.svelte';
  import PanelHeader from './components/PanelHeader.svelte';
  import RecipeDraftEditor from './components/RecipeDraftEditor.svelte';
  import StatusPanel from './components/StatusPanel.svelte';
  import SyncQrSheet from './components/SyncQrSheet.svelte';
  import { SidePanelController } from './controller.svelte';

  const ctrl = new SidePanelController();

  onMount(() => {
    void ctrl.init();
  });

  onDestroy(() => {
    ctrl.dispose();
  });

  const busy = $derived(
    ctrl.view === 'scraping' ||
      ctrl.view === 'grouping' ||
      ctrl.downloading,
  );
</script>

<div class="ext-shell">
  <div class="header-anchor">
    <PanelHeader
      host={ctrl.tabHost}
      {busy}
      mizeOrigin={ctrl.sync.mizeOrigin}
      onRescrape={() => void ctrl.scrapeAndGroup()}
      onSaveOrigin={(raw) => ctrl.sync.updateOrigin(raw)}
      onResetOrigin={() => ctrl.sync.resetOrigin()}
    />

    {#if ctrl.tabChanged && ctrl.view === 'editing'}
      <div class="tab-banner" role="status">
        <span class="tab-banner-label">New page</span>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={() => void ctrl.scrapeAndGroup()}
        >
          Scrape
        </button>
      </div>
    {/if}
  </div>

  <main class="ext-main">
    {#if ctrl.view === 'editing' && ctrl.draft}
      <RecipeDraftEditor
        draft={ctrl.draft}
        photoPreviewUrl={ctrl.photo.previewUrl}
        photoLoading={ctrl.photo.loading}
        photoRemoved={ctrl.photo.removed}
        photoIndex={ctrl.photo.index}
        photoTotal={ctrl.photo.candidates.length}
        onPrevPhoto={() => ctrl.photo.cycle(-1)}
        onNextPhoto={() => ctrl.photo.cycle(1)}
        onTogglePhotoRemove={() => ctrl.photo.toggleRemoved()}
        onName={(v) => ctrl.updateDraftField('name', v)}
        onYield={(v) => ctrl.updateDraftField('yieldInput', v)}
        onDifficulty={(v) => ctrl.updateDraftField('difficulty', v)}
        onEquipment={(v) => ctrl.updateDraftField('equipmentInput', v)}
        onSource={(v) => ctrl.updateDraftField('source', v)}
        onUpdateGroup={(i, next) => ctrl.updateGroup(i, next)}
        onMoveGroup={(i, delta) => ctrl.moveGroup(i, delta)}
        onRemoveGroup={(i) => ctrl.removeGroup(i)}
        onAddGroup={() => ctrl.addGroup()}
      />
    {:else}
      <StatusPanel
        view={ctrl.view}
        availability={ctrl.availability}
        errorMessage={ctrl.errorMessage}
        downloadPercent={ctrl.downloadPercent}
        downloading={ctrl.downloading}
        hasStructuredFallback={ctrl.hasStructuredFallback}
        onCancel={() => ctrl.cancelActive()}
        onRetry={() => void ctrl.scrapeAndGroup()}
        onDownloadModel={() => void ctrl.startModelDownload()}
        onUseFallback={() => ctrl.useStructuredFallback()}
      />
    {/if}
  </main>

  {#if ctrl.view === 'editing' && ctrl.draft}
    <ActionFooter
      disabled={!ctrl.canExport}
      downloaded={ctrl.downloaded}
      onSyncQr={() => void ctrl.openSync()}
      onDownload={() => void ctrl.downloadRecipe()}
    />
  {/if}

  <SyncQrSheet
    open={ctrl.sync.open}
    recipeName={ctrl.draft?.name ?? ''}
    syncState={ctrl.sync.state}
    onRetry={() => void ctrl.openSync()}
    onClose={() => ctrl.sync.stop()}
  />
</div>

<style>
  .ext-shell {
    min-block-size: 100dvh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
  }

  .header-anchor {
    position: sticky;
    inset-block-start: 0;
    z-index: 20;
  }

  .ext-main {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  /* Overlay bar so tab changes never shift editor layout */
  .tab-banner {
    position: absolute;
    inset-block-start: 100%;
    inset-inline: 0;
    z-index: 25;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.45rem 0.75rem;
    background: var(--accent-soft);
    border-block-end: 1.5px solid var(--accent);
    box-shadow: var(--shadow-sm);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
  }

  .tab-banner-label {
    color: var(--ink);
  }

  /* Compiled Svelte :global() overrides keeping GroupEditor & GroupTimeControls crisp at 320px */
  .ext-shell :global(.step-card-head) {
    padding: 0.55rem 0.7rem;
    gap: 0.45rem;
  }

  .ext-shell :global(.card-col) {
    padding: 0.7rem;
  }

  .ext-shell :global(.step-spec-strip .spec-cell) {
    padding: 0.4rem 0.45rem;
    gap: 0.15rem;
    min-inline-size: 0;
  }

  .ext-shell :global(.step-spec-strip .spec-head) {
    gap: 0.3rem;
  }

  .ext-shell :global(.step-spec-strip .spec-label) {
    font-size: 0.66rem;
    letter-spacing: 0.04em;
  }

  .ext-shell :global(.step-spec-strip .spec-input) {
    font-size: 0.9rem;
  }
</style>
