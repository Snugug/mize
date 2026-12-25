<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { RecipeIconName } from '$components/ui/composite-icons';
  import ActionFooter from './components/ActionFooter.svelte';
  import PanelHeader from './components/PanelHeader.svelte';
  import RecipeDraftEditor from './components/RecipeDraftEditor.svelte';
  import StatusPanel from './components/StatusPanel.svelte';
  import SyncQrSheet from './components/SyncQrSheet.svelte';
  import { SidePanelController } from './controller.svelte';

  const ctrl = new SidePanelController();
  let recipeIcon = $state<RecipeIconName>('book-download');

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
      {recipeIcon}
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
        {recipeIcon}
        availability={ctrl.availability}
        errorMessage={ctrl.errorMessage}
        downloadPercent={ctrl.downloadPercent}
        downloading={ctrl.downloading}
        hasStructuredFallback={ctrl.hasStructuredFallback}
        onSelectIcon={(icon) => (recipeIcon = icon)}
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
      onSyncQr={() => void ctrl.runExport('sync')}
      onDownload={() => void ctrl.runExport('download')}
    />
  {/if}

  <SyncQrSheet
    open={ctrl.sync.open}
    recipeName={ctrl.draft?.name ?? ''}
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
