<script lang="ts">
  /**
   * Centered dashed hairline divider with Add Step and Insert Sub-Recipe actions.
   * Reused across both Base recipe editing and Variant editing (top, between steps, and bottom).
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    onStep: () => void;
    onSubRecipe: () => void;
  }

  const { onStep, onSubRecipe }: Props = $props();
</script>

<div class="insert-divider">
  <div class="insert-actions">
    <button type="button" class="insert-btn" onclick={onStep}>
      <Icon name="plus" size={14} />
      <span>Add Step</span>
    </button>

    <button type="button" class="insert-btn" onclick={onSubRecipe}>
      <Icon name="book" size={14} />
      <span>Insert Sub-Recipe</span>
    </button>
  </div>
</div>

<style>
  .insert-divider {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }

  .insert-divider::before,
  .insert-divider::after {
    content: '';
    flex: 1;
    border-block-start: 1px dashed var(--border);
  }

  .insert-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
  }

  .insert-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-block-size: 1.95rem;
    padding: 0.15rem 0.65rem;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink-muted);
    font-size: 0.78rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .insert-btn:hover {
    background: var(--surface-bright);
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .insert-btn {
      min-block-size: 2.25rem;
    }
  }
</style>
