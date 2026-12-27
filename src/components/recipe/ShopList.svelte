<script lang="ts">
  /**
   * Aggregated shopping checklist shared by Recipe Shop View and Meal Shop View.
   */
  import type { Snippet } from 'svelte';
  import type { AggregatedIngredient } from '$lib/types';
  import ConfirmDialog from '$components/ui/ConfirmDialog.svelte';
  import Icon from '$components/ui/Icon.svelte';

  export type ShopListItem = AggregatedIngredient & {
    partial?: boolean;
    checkedSources?: string[];
  };

  interface Props {
    items: readonly ShopListItem[];
    checkedKeys: string[];
    title?: string;
    showBar?: boolean;
    showSources?: boolean;
    emptyText?: string;
    barControls?: Snippet;
    belowBar?: Snippet;
    onToggle: (canonicalKey: string) => void;
    onReset: () => void;
  }

  const {
    items,
    checkedKeys,
    title,
    showBar = true,
    showSources = false,
    emptyText = 'No ingredients.',
    barControls,
    belowBar,
    onToggle,
    onReset,
  }: Props = $props();

  let resetDialogOpen = $state(false);
  const checkedSet = $derived(new Set(checkedKeys));
  const hasAnyChecked = $derived(
    items.some(
      (i) =>
        checkedSet.has(i.canonicalKey) || (i.checkedSources?.length ?? 0) > 0,
    ),
  );

  function handleConfirmReset(): void {
    resetDialogOpen = false;
    onReset();
  }
</script>

<div class="shop-wrap">
  {#if showBar}
    <div class="shop-bar">
      {#if title}
        <h2 class="shop-title">{title}</h2>
      {/if}

      {#if barControls}
        <div class="shop-bar-controls">
          {@render barControls()}
        </div>
      {/if}

      <button
        type="button"
        class="btn btn-ghost btn-icon reset-btn"
        aria-label="Reset purchased items"
        title="Reset purchased items"
        disabled={!hasAnyChecked}
        onclick={() => (resetDialogOpen = true)}
      >
        <Icon name="reset" size={17} />
      </button>
    </div>
  {/if}

  {#if belowBar}
    {@render belowBar()}
  {/if}

  {#if items.length === 0}
    <p class="empty">{emptyText}</p>
  {:else}
    <ul class="shop-list">
      {#each items as item (item.canonicalKey)}
        <li class={['shop-row', checkedSet.has(item.canonicalKey) && 'done']}>
          <label class="shop-label">
            <input
              type="checkbox"
              checked={checkedSet.has(item.canonicalKey)}
              indeterminate={Boolean(item.partial)}
              onchange={() => onToggle(item.canonicalKey)}
            />
            <span class="shop-item-body">
              <span
                class={[
                  'shop-amount',
                  'tabular',
                  'fractions',
                  !(item.alternatives || item.amountSummary) && 'empty-amt',
                ]}
              >
                {item.alternatives ? 'Either' : item.amountSummary || '—'}
              </span>
              <span class="shop-name">
                {#if item.alternatives}
                  <span class="alt-choice">
                    {#each item.alternatives as alt, i}
                      {#if i > 0}{' '}<em class="or-sep">or</em>{' '}{/if}{#if alt.amountSummary}<strong class="alt-qty tabular fractions">{alt.amountSummary}</strong>{' '}{/if}{alt.displayName}
                    {/each}
                  </span>
                {:else}
                  <span>{item.displayName}</span>
                {/if}
                {#if showSources && (item.sources.length > 0 || (item.checkedSources?.length ?? 0) > 0)}
                  <span class="sources">
                    {item.sources.join(' · ')}{#if item.checkedSources && item.checkedSources.length > 0}{#if item.sources.length > 0}{' · '}{/if}{#each item.checkedSources as src, i}{#if i > 0}{' · '}{/if}<span class="checked-source"><span aria-hidden="true">✓</span><span class="sr-only">purchased for</span>{'\u00A0'}{src}</span>{/each}{/if}
                  </span>
                {/if}
              </span>
            </span>
          </label>
        </li>
      {/each}
    </ul>
  {/if}
</div>

{#if showBar}
  <ConfirmDialog
    open={resetDialogOpen}
    title="Reset purchased items"
    message="Uncheck all purchased items in this grocery list?"
    confirmLabel="Reset"
    onConfirm={handleConfirmReset}
    onCancel={() => (resetDialogOpen = false)}
  />
{/if}

<style>
  .shop-wrap {
    container-type: inline-size;
    display: grid;
    gap: var(--space-3);
  }

  .shop-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }

  .shop-bar-controls {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }

  .shop-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.35rem, 2.3vw, 1.65rem);
  }

  .reset-btn {
    margin-inline-start: auto;
  }

  .reset-btn:disabled {
    visibility: hidden;
  }

  .shop-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: auto fit-content(5.5rem) minmax(0, 1fr);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }

  .shop-row {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: auto minmax(3rem, 5rem) minmax(0, 1fr);
    grid-template-columns: subgrid;
  }

  .shop-row:not(:last-child) {
    border-block-end: 1px solid var(--border);
  }

  .shop-label {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: auto minmax(3rem, 5rem) minmax(0, 1fr);
    grid-template-columns: subgrid;
    align-items: start;
    column-gap: 0.65rem;
    min-block-size: 2.85rem;
    padding: 0.65rem var(--space-4);
    line-height: 1.4;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .shop-label:hover {
    background: var(--surface-bright);
  }

  .shop-label:hover input[type='checkbox']:not(:checked) {
    border-color: var(--accent);
  }

  .shop-row:not(.done) .shop-label:hover .shop-name {
    color: var(--accent);
  }

  input[type='checkbox'] {
    --cb-size: 1.25rem;
    inline-size: var(--cb-size);
    block-size: var(--cb-size);
    margin: 0;
    margin-block-start: calc((1lh - var(--cb-size)) / 2);
    accent-color: var(--accent);
    cursor: pointer;
  }

  .shop-item-body {
    display: contents;
  }

  .shop-amount {
    font-weight: var(--font-body-bold-weight);
    color: var(--accent);
    font-size: 0.92rem;
    line-height: 1.4;
  }

  .shop-name {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-inline-size: 0;
    line-height: 1.4;
    transition: color 120ms ease;
  }

  .sources {
    font-size: 0.78rem;
    color: var(--ink-faint);
  }

  .checked-source {
    text-decoration: line-through;
    color: var(--ink-faint);
  }

  .alt-qty {
    color: var(--accent);
  }

  .or-sep {
    font-style: italic;
    color: var(--ink-muted);
  }

  .shop-row.done .shop-amount,
  .shop-row.done .shop-name {
    text-decoration: line-through;
    color: var(--ink-faint);
  }

  .empty {
    padding: var(--space-5) 0;
    text-align: center;
    color: var(--ink-muted);
    border-block: 1px solid var(--border);
  }

  @container (width < 480px) {
    .shop-list,
    .shop-row {
      display: block;
    }

    .shop-label {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: start;
      gap: 0.6rem;
      padding: 0.6rem 0.75rem;
    }

    .shop-item-body {
      display: block;
      min-inline-size: 0;
      line-height: 1.4;
    }

    .shop-amount {
      display: inline;
      margin-inline-end: 0.35rem;
    }

    .shop-amount.empty-amt {
      display: none;
    }

    .shop-name {
      display: inline;
    }

    .sources {
      display: block;
      margin-block-start: 0.12rem;
    }
  }
</style>
