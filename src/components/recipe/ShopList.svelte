<script lang="ts">
  /**
   * Aggregated shopping checklist shared by Recipe Shop View and Meal Shop View.
   */
  import type { AggregatedIngredient } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    items: AggregatedIngredient[];
    checkedKeys: string[];
    showSources?: boolean;
    onToggle: (canonicalKey: string) => void;
    onReset: () => void;
  }

  const {
    items,
    checkedKeys,
    showSources = false,
    onToggle,
    onReset,
  }: Props = $props();

  const checkedSet = $derived(new Set(checkedKeys));
  const purchasedCount = $derived(
    items.filter((i) => checkedSet.has(i.canonicalKey)).length,
  );
</script>

<div class="shop-wrap">
  <div class="shop-bar">
    <span class="progress tabular">
      {purchasedCount} / {items.length} purchased
    </span>

    <button
      type="button"
      class="btn btn-ghost btn-sm reset-btn"
      disabled={purchasedCount === 0}
      onclick={onReset}
    >
      <Icon name="reset" size={15} />
      <span>Reset</span>
    </button>
  </div>

  {#if items.length === 0}
    <p class="empty">No ingredients.</p>
  {:else}
    <ul class="shop-list">
      {#each items as item (item.canonicalKey)}
        <li class={['shop-row', checkedSet.has(item.canonicalKey) && 'done']}>
          <label class="shop-label">
            <input
              type="checkbox"
              checked={checkedSet.has(item.canonicalKey)}
              onchange={() => onToggle(item.canonicalKey)}
            />
            <span class="shop-amount tabular">
              {item.alternatives ? 'Either' : item.amountSummary || '—'}
            </span>
            <span class="shop-name">
              {#if item.alternatives}
                <span class="alt-choice">
                  {#each item.alternatives as alt, i}
                    {#if i > 0}{' '}<em class="or-sep">or</em>{' '}{/if}{#if alt.amountSummary}<strong class="alt-qty tabular">{alt.amountSummary}</strong>{' '}{/if}{alt.displayName}
                  {/each}
                </span>
              {:else}
                <span>{item.displayName}</span>
              {/if}
              {#if showSources && item.sources.length > 0}
                <span class="sources">{item.sources.join(' · ')}</span>
              {/if}
            </span>
          </label>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .shop-wrap {
    display: grid;
    gap: var(--space-3);
  }

  .shop-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-block-size: 2.4rem;
  }

  .progress {
    font-size: 0.88rem;
    font-weight: var(--font-body-bold-weight);
    color: var(--ink-muted);
  }

  .reset-btn:disabled {
    visibility: hidden;
  }

  .shop-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }

  .shop-row:not(:last-child) {
    border-block-end: 1px solid var(--border);
  }

  .shop-label {
    display: grid;
    grid-template-columns: auto minmax(5.5rem, 8.5rem) 1fr;
    align-items: center;
    gap: 0.75rem;
    min-block-size: 3rem;
    padding: 0.65rem var(--space-4);
    cursor: pointer;
  }

  .shop-label:hover {
    background: var(--surface-subtle);
  }

  input[type='checkbox'] {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .shop-amount {
    font-weight: var(--font-body-bold-weight);
    color: var(--accent);
    font-size: 0.94rem;
  }

  .shop-name {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-inline-size: 0;
  }

  .sources {
    font-size: 0.78rem;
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
</style>
