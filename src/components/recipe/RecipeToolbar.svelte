<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { YieldSpec } from '$lib/types';
  import ConfirmDialog from '$components/ui/ConfirmDialog.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import ScaleBar from '$components/ui/ScaleBar.svelte';

  interface Props {
    embedded: boolean;
    embeddedTitle?: Snippet;
    mode: 'cook' | 'shop';
    scale: number;
    yieldSpec: YieldSpec;
    hasCookProgress: boolean;
    onModeChange: (next: 'cook' | 'shop') => void;
    onScaleChange: (next: number) => void;
    onResetProgress: () => void;
  }

  const {
    embedded,
    embeddedTitle,
    mode,
    scale,
    yieldSpec,
    hasCookProgress,
    onModeChange,
    onScaleChange,
    onResetProgress,
  }: Props = $props();

  let resetDialogOpen = $state(false);

  function handleConfirmReset(): void {
    resetDialogOpen = false;
    onResetProgress();
  }
</script>

<div class={['toolbar', embedded && 'embedded']}>
  {#if embedded}
    {#if embeddedTitle}
      <div class="embedded-heading">
        {@render embeddedTitle()}
      </div>
    {/if}
  {:else}
    <div class="tablist" role="tablist" aria-label="Recipe mode">
      <button
        type="button"
        role="tab"
        id="tab-cook"
        class="tab"
        aria-selected={mode === 'cook'}
        onclick={() => onModeChange('cook')}
      >
        <Icon name="utensils" size={16} />
        <span>Cook</span>
      </button>
      <button
        type="button"
        role="tab"
        id="tab-shop"
        class="tab"
        aria-selected={mode === 'shop'}
        onclick={() => onModeChange('shop')}
      >
        <Icon name="cart" size={16} />
        <span>Shop</span>
      </button>
    </div>
  {/if}

  <div class="toolbar-controls">
    {#if mode === 'cook'}
      <button
        type="button"
        class="btn btn-ghost btn-icon reset-btn"
        aria-label="Reset checked steps"
        title="Reset checked steps"
        disabled={!hasCookProgress}
        onclick={() => (resetDialogOpen = true)}
      >
        <Icon name="reset" size={17} />
      </button>
    {/if}

    <ScaleBar {scale} {yieldSpec} onChange={onScaleChange} />
  </div>
</div>

<ConfirmDialog
  open={resetDialogOpen}
  title="Reset checked steps"
  message="Uncheck all completed cooking steps for this recipe?"
  confirmLabel="Reset"
  onConfirm={handleConfirmReset}
  onCancel={() => (resetDialogOpen = false)}
/>

<style>
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    padding-block-end: 0.45rem;
    border-block-end: 2px solid var(--border-strong);
  }

  .toolbar.embedded {
    align-items: flex-end;
    padding-block-end: 0;
    border-block-end: 0;
  }

  .embedded-heading {
    flex: 1 1 16rem;
    min-inline-size: 0;
  }

  .toolbar-controls {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin-inline-start: auto;
  }

  .reset-btn:disabled {
    visibility: hidden;
  }

  .tablist {
    display: inline-flex;
    gap: 0.25rem;
  }

  .tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-block-size: 2.5rem;
    padding: 0.35rem 0.85rem;
    border: 0;
    background: transparent;
    color: var(--ink-muted);
    font-weight: var(--font-body-bold-weight);
    font-size: 0.94rem;
  }

  .tab:hover {
    color: var(--accent);
  }

  .tab[aria-selected='true'] {
    color: var(--ink);
  }

  .tab[aria-selected='true']::after {
    content: '';
    position: absolute;
    inset-inline: 0.3rem;
    inset-block-end: -2px;
    border-block-end: 3px solid var(--accent);
  }
</style>
