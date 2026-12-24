<script lang="ts">
  /**
   * Removable active filter chips shared by Meal and Global Grocery Lists.
   */
  import Icon from '$components/ui/Icon.svelte';

  export interface ActiveChip {
    key: string;
    label: string;
    onRemove: () => void;
  }

  interface Props {
    chips: readonly ActiveChip[];
    ariaLabel?: string;
  }

  const { chips, ariaLabel = 'Active filters' }: Props = $props();
</script>

{#if chips.length > 0}
  <div class="active-chips" role="group" aria-label={ariaLabel}>
    {#each chips as chip (chip.key)}
      <button
        type="button"
        class="filter-chip"
        aria-label={`Remove ${chip.label} filter`}
        onclick={chip.onRemove}
      >
        <span>{chip.label}</span>
        <Icon name="close" size={13} />
      </button>
    {/each}
  </div>
{/if}

<style>
  .active-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-block-size: 2rem;
    padding: 0.2rem 0.55rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--spine-bg);
    color: var(--spine-ink);
    font-size: 0.8rem;
    font-weight: var(--font-body-bold-weight);
    cursor: pointer;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .filter-chip:hover {
    background: var(--spine-surface);
    color: var(--spine-gold-bright);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .filter-chip {
      min-block-size: 2.75rem;
      padding-inline: 0.7rem;
    }
  }
</style>
