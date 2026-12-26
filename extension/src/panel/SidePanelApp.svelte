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
      {busy}
      highlightAction={ctrl.tabChanged}
      onDownloadRecipe={() => void ctrl.scrapeAndGroup()}
    />
  </div>

  <main class="ext-main">
    {#if ctrl.view === 'editing' && ctrl.draft}
      <RecipeDraftEditor
        draft={ctrl.draft}
        photoDisplayUrl={ctrl.photo.displayUrl}
        photoIndex={ctrl.photo.index}
        photoTotal={ctrl.photo.candidates.length}
        onPrevPhoto={() => ctrl.photo.cycle(-1)}
        onNextPhoto={() => ctrl.photo.cycle(1)}
        onPhotoFile={(file) => void ctrl.photo.setFile(file)}
        onRemovePhoto={() => ctrl.photo.remove()}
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
        onStart={() => void ctrl.scrapeAndGroup()}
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
      preparing={ctrl.sync.preparing}
      downloaded={ctrl.sync.downloaded}
      onSync={() => void ctrl.runExport('sync')}
      onDownload={() => void ctrl.runExport('download')}
    />
  {/if}

  <SyncQrSheet
    open={ctrl.sync.open}
    syncState={ctrl.sync.state}
    onRetry={() => void ctrl.runExport('sync')}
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
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }
</style>
