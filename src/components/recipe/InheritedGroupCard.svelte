<script lang="ts">
  /**
   * Compact dashed-border card for a skipped base step when editing a variant.
   * Shows the dimmed strikethrough step title and an icon-only Restore action.
   */
  import type { RecipeGroup } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    group: RecipeGroup;
    index: number;
    onRestore: () => void;
  }

  const { group, index, onRestore }: Props = $props();

  const title = $derived(group.title?.trim() || `Step ${index + 1}`);
</script>

<section class="inherited-card is-skipped" aria-label={title}>
  <header class="inherited-head">
    <span class="inherited-title">{title}</span>

    <div class="inherited-actions" role="group" aria-label="Step actions">
      <button
        type="button"
        class="btn btn-ghost btn-icon"
        data-restore-btn={group.id}
        onclick={onRestore}
        title="Restore step"
        aria-label={`Restore ${title}`}
      >
        <Icon name="eye" size={18} />
      </button>
    </div>
  </header>
</section>

<style>
  .inherited-card {
    border: 1.5px dashed var(--border);
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--surface) 74%, var(--bg));
    opacity: 0.78;
  }

  .inherited-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem var(--space-3);
    padding: 0.65rem var(--space-4);
  }

  .inherited-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: 1rem;
    text-decoration: line-through;
    color: var(--ink-muted);
  }

  .inherited-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    margin-inline-start: auto;
  }
</style>
