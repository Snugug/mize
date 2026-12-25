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
      <span class="tab-banner-label">New page detected</span>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => void ctrl.scrapeAndGroup()}
      >
        Scrape
      </button>
    </div>
  {/if}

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
        errorMessage={ctrl.errorMessage}
        downloadPercent={ctrl.downloadPercent}
        downloading={ctrl.downloading}
        needsDownloadGesture={ctrl.needsDownloadGesture}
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

  .ext-main {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .tab-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.45rem 0.75rem;
    background: var(--accent-soft);
    border-block-end: 1.5px solid var(--accent);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
  }

  .tab-banner-label {
    color: var(--ink);
  }
</style>
