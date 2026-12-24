<script lang="ts">
  /**
   * Compact timing, oven temperature, scheduler reason, and conflict chips for a PrepTaskCard.
   */
  import { formatTimeSpan } from '$lib/nlp';
  import type { PrepTask } from '$lib/planner/types';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    task: PrepTask;
  }

  const { task }: Props = $props();

  const visibleReasons = $derived(
    task.reasons.filter((r) => r.kind !== 'estimated-time').slice(0, 2),
  );
</script>

<span class="task-meta">
  {#if task.activeMinutes > 0}
    <span
      class="time-item time-active tabular"
      title={task.estimated ? 'Estimated active prep time' : undefined}
    >
      {task.estimated ? '~' : ''}{formatTimeSpan({ minMinutes: task.activeMinutes })}
    </span>
  {/if}
  {#if task.inactiveMinutes > 0}
    <span class="time-item time-inactive tabular">
      {formatTimeSpan({ minMinutes: task.inactiveMinutes })}
    </span>
  {/if}
  {#if task.restMinutes > 0}
    <span class="time-item time-rest tabular">
      Rest {formatTimeSpan({ minMinutes: task.restMinutes })}
    </span>
  {/if}
  {#if task.ovenTempF}
    <span class="meta-chip oven-chip tabular">
      <Icon name="oven" size={13} />
      <span>{task.ovenTempF}°F</span>
    </span>
  {/if}
  {#each visibleReasons as reason (reason.kind)}
    <span
      class={['meta-chip', reason.kind === 'pinned' && 'pin-chip']}
      title={reason.detail}
    >
      {reason.label}
    </span>
  {/each}
  {#if task.conflict}
    <span class="meta-chip conflict-chip" title={task.conflict.detail}>
      <Icon name="warning" size={13} />
      <span>{task.conflict.label}</span>
    </span>
  {/if}
</span>

<style>
  .task-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
    margin-block-start: 0.15rem;
  }

  .meta-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.16rem 0.48rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
    color: var(--ink);
    font-size: 0.74rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1.3;
    white-space: nowrap;
  }

  .oven-chip {
    background: var(--surface-bright);
    border-color: var(--border-strong);
  }

  .pin-chip {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }

  .conflict-chip {
    background: var(--danger-soft);
    border-color: var(--danger);
    color: var(--danger);
  }
</style>
