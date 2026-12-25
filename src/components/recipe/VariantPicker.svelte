<script lang="ts">
  /**
   * Wrapping variant pill selector — every variant stays visible in full (no overflow hiding or truncation).
   * Optional `trailing` snippet flows inside the same wrap container (stuck bottom-right via margin-inline-start: auto).
   */
  import type { Snippet } from 'svelte';

  export interface VariantPickerItem {
    id: string | null;
    label: string;
  }

  interface Props {
    items: VariantPickerItem[];
    activeId: string | null;
    ariaLabel: string;
    tone: 'dark' | 'light';
    onSelect: (id: string | null) => void;
    trailing?: Snippet;
  }

  const { items, activeId, ariaLabel, tone, onSelect, trailing }: Props =
    $props();

  const keyOf = (id: string | null): string => (id === null ? '__base__' : id);
</script>

<div class={['vpick-flow', `tone-${tone}`]}>
  <div class="vpick-group" role="group" aria-label={ariaLabel}>
    {#each items as item (keyOf(item.id))}
      <button
        type="button"
        class="vpick-btn"
        aria-pressed={activeId === item.id}
        onclick={() => onSelect(item.id)}
      >
        {item.label}
      </button>
    {/each}
  </div>
  {#if trailing}
    {@render trailing()}
  {/if}
</div>

<style>
  .vpick-flow {
    --vpick-h: 2.2rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    min-inline-size: 0;
  }

  /* display: contents keeps semantic role="group" while letting pills and trailing actions flow seamlessly together */
  .vpick-group {
    display: contents;
  }

  .vpick-btn {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--vpick-h);
    padding: 0.25rem 0.72rem;
    border-radius: var(--radius-md);
    font-size: 0.88rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    text-align: left;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  /* Dark hero surface: transparent outlined pills, Harvest Gold filled active pill (no underline) */
  .tone-dark .vpick-btn {
    border: 1.5px solid var(--spine-border);
    background: transparent;
    color: var(--spine-muted);
  }

  .tone-dark .vpick-btn:hover {
    border-color: var(--spine-gold);
    color: var(--spine-ink);
  }

  .tone-dark .vpick-btn[aria-pressed='true'] {
    background: var(--spine-gold);
    border-color: var(--spine-gold);
    color: var(--spine-bg);
  }

  /* Light editor surface: warm cream pills, Mize burnt-orange accent active pill */
  .tone-light .vpick-btn {
    border: 1.5px solid var(--border);
    background: var(--surface);
    color: var(--ink-muted);
  }

  .tone-light .vpick-btn:hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .tone-light .vpick-btn[aria-pressed='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .vpick-flow {
      --vpick-h: 2.5rem;
    }
  }
</style>
