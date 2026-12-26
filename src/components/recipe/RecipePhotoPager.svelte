<script lang="ts">
  /**
   * Bottom-left candidate pager for RecipePhotoPanel when multiple scraped photos exist.
   * Mirrors RecipePhotoActions' cream-and-espresso button group grammar.
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    index: number;
    total: number;
    onPrev: () => void;
    onNext: () => void;
  }

  const { index, total, onPrev, onNext }: Props = $props();
</script>

<div class="photo-pager" role="group" aria-label="Choose scraped photo">
  <button
    type="button"
    class="pager-btn"
    aria-label="Previous photo"
    title="Previous photo"
    onclick={onPrev}
  >
    <Icon name="left" size={18} />
  </button>
  <span class="photo-count tabular">{index + 1}/{total}</span>
  <button
    type="button"
    class="pager-btn"
    aria-label="Next photo"
    title="Next photo"
    onclick={onNext}
  >
    <Icon name="right" size={18} />
  </button>
</div>

<style>
  .photo-pager {
    position: absolute;
    inset-block-end: 0.65rem;
    inset-inline-start: 0.65rem;
    z-index: 2;
    display: inline-flex;
    align-items: stretch;
    block-size: var(--ctrl-h, 2.5rem);
    border-radius: var(--radius-md);
    box-shadow: 0 2px 8px rgb(36 21 11 / 0.32);
  }

  .pager-btn,
  .photo-count {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    block-size: 100%;
    border: 1.5px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink);
  }

  .pager-btn {
    inline-size: var(--ctrl-h, 2.5rem);
    padding: 0;
    cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .photo-count {
    margin-inline-start: -1.5px;
    padding-inline: 0.5rem;
    min-inline-size: 2.75rem;
    font-size: 0.8rem;
    font-weight: var(--font-body-bold-weight);
  }

  .pager-btn:first-child {
    border-start-start-radius: var(--radius-md);
    border-end-start-radius: var(--radius-md);
  }

  .pager-btn:last-child {
    margin-inline-start: -1.5px;
    border-start-end-radius: var(--radius-md);
    border-end-end-radius: var(--radius-md);
  }

  .pager-btn:hover {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .pager-btn:focus-visible {
    z-index: 2;
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }
</style>
