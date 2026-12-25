<script lang="ts">
  /**
   * Compact dashed-border card for an inherited or skipped base step when editing a variant.
   * Shows step title, time badges (when not skipped), and icon-only edit / eye-off / eye actions.
   */
  import { formatTimeSpan } from '$lib/nlp';
  import type { RecipeGroup } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    group: RecipeGroup;
    index: number;
    skipped: boolean;
    onCustomize: () => void;
    onSkip: () => void;
    onRestore: () => void;
  }

  const { group, index, skipped, onCustomize, onSkip, onRestore }: Props =
    $props();

  const title = $derived(group.title?.trim() || `Step ${index + 1}`);
  const hasTimes = $derived(
    Boolean(group.times.active || group.times.inactive || group.times.rest),
  );
</script>

<section class={['inherited-card', skipped && 'is-skipped']} aria-label={title}>
  <header class="inherited-head">
    <span class="inherited-title">{title}</span>

    <div class="inherited-right">
      {#if !skipped && hasTimes}
        <div class="inherited-times">
          {#if group.times.active}
            <span class="time-item time-active tabular">
              <strong>Active</strong> {formatTimeSpan(group.times.active)}
            </span>
          {/if}
          {#if group.times.inactive}
            <span class="time-item time-inactive tabular">
              <strong>Inactive</strong> {formatTimeSpan(group.times.inactive)}
            </span>
          {/if}
          {#if group.times.rest}
            <span class="time-item time-rest tabular">
              <strong>Rest</strong> {formatTimeSpan(group.times.rest)}
            </span>
          {/if}
        </div>
      {/if}

      <div class="inherited-actions" role="group" aria-label="Step actions">
        {#if skipped}
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            onclick={onRestore}
            title="Restore step"
            aria-label={`Restore ${title}`}
          >
            <Icon name="eye" size={18} />
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            onclick={onCustomize}
            title="Customize step"
            aria-label={`Customize ${title}`}
          >
            <Icon name="edit" size={18} />
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            onclick={onSkip}
            title="Skip step"
            aria-label={`Skip ${title}`}
          >
            <Icon name="eye-off" size={18} />
          </button>
        {/if}
      </div>
    </div>
  </header>
</section>

<style>
  .inherited-card {
    border: 1.5px dashed var(--border);
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--surface) 76%, var(--bg));
  }

  .inherited-card.is-skipped {
    opacity: 0.72;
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
    color: var(--ink);
  }

  .inherited-card.is-skipped .inherited-title {
    text-decoration: line-through;
    color: var(--ink-muted);
  }

  .inherited-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem 0.75rem;
    margin-inline-start: auto;
  }

  .inherited-times {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .inherited-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
</style>
