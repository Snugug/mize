<script lang="ts">
  /**
   * Expandable meal prep task card with non-nested sibling controls:
   * completion checkbox (with indeterminate state), disclosure button, and right-aligned actions.
   */
  import type { PrepTask } from '$lib/planner/types';
  import { isGroupComplete } from '$lib/state/meal-sessions.svelte';
  import type {
    CookSessionRecord,
    MealStepOverride,
    RecipeGroup,
  } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import PrepTaskBody from './PrepTaskBody.svelte';
  import PrepTaskChips from './PrepTaskChips.svelte';
  import PrepTaskOverridePopover from './PrepTaskOverridePopover.svelte';

  interface Props {
    task: PrepTask;
    group?: RecipeGroup;
    session?: CookSessionRecord;
    serveDate?: string;
    checkedSynthetic: boolean;
    onToggleStepAll: () => void;
    onToggleIngredient: (ingredientId: string) => void;
    onToggleProcedureLine: (lineKey: string) => void;
    onToggleSynthetic: () => void;
    onSetOverride: (taskId: string, next: MealStepOverride | null) => void;
    onDismissSynthetic: (taskId: string) => void;
    onOpenRecipe: (recipeId: string) => void;
  }

  const {
    task,
    group,
    session,
    serveDate,
    checkedSynthetic,
    onToggleStepAll,
    onToggleIngredient,
    onToggleProcedureLine,
    onToggleSynthetic,
    onSetOverride,
    onDismissSynthetic,
    onOpenRecipe,
  }: Props = $props();

  const uid = $props.id();
  const bodyId = `prep-body-${uid}`;
  let open = $state(false);
  let checkEl = $state<HTMLInputElement>();

  const progress = $derived.by(() => {
    if (task.kind === 'synthetic') {
      return {
        done: checkedSynthetic ? 1 : 0,
        total: 1,
        allDone: checkedSynthetic,
        partial: false,
      };
    }
    if (!group) {
      return { done: 0, total: 1, allDone: false, partial: false };
    }
    return isGroupComplete(group, session);
  });

  $effect(() => {
    if (checkEl) {
      checkEl.indeterminate = progress.partial;
    }
  });

  const scaleLabel = $derived(
    task.scale !== 1
      ? `${Number.isInteger(task.scale) ? task.scale : Number(task.scale.toFixed(2))}×`
      : undefined,
  );
</script>

<article class={['task-card', progress.allDone && 'is-done', task.kind === 'synthetic' && 'is-synthetic']}>
  <div class="task-head">
    <label class="task-check-wrap">
      <input
        bind:this={checkEl}
        type="checkbox"
        name={`task-done-${task.id}`}
        checked={progress.allDone}
        aria-label={`Mark ${task.recipeName} — ${task.title} complete`}
        onchange={() =>
          task.kind === 'synthetic' ? onToggleSynthetic() : onToggleStepAll()}
      />
    </label>

    <button
      type="button"
      class="task-toggle"
      aria-expanded={open}
      aria-controls={bodyId}
      onclick={() => (open = !open)}
    >
      <span class={['chev', open && 'open']} aria-hidden="true">
        <Icon name="right" size={18} />
      </span>

      <span class="task-main">
        <span class="task-top">
          <span class="task-dish">{task.recipeName}</span>
          {#if scaleLabel}
            <span class="scale-pill tabular">{scaleLabel}</span>
          {/if}
          {#if progress.total > 1}
            <span class="step-frac tabular">{progress.done}/{progress.total}</span>
          {/if}
        </span>
        <span class="task-title">{task.title}</span>
        <PrepTaskChips {task} />
      </span>
    </button>

    <div class="task-actions">
      <PrepTaskOverridePopover
        {task}
        {serveDate}
        {onSetOverride}
        {onDismissSynthetic}
      />

      {#if task.kind === 'step'}
        <button
          type="button"
          class="btn btn-ghost btn-icon open-btn"
          aria-label={`Open ${task.recipeName} in Cook view`}
          title={`Open ${task.recipeName}`}
          onclick={() => onOpenRecipe(task.recipeId)}
        >
          <Icon name="link" size={17} />
        </button>
      {/if}
    </div>
  </div>

  <div id={bodyId} hidden={!open}>
    {#if open}
      <PrepTaskBody
        {task}
        {group}
        checkedIngredientIds={session?.checkedIngredientIds ?? []}
        checkedGroupIds={session?.checkedGroupIds ?? []}
        {onToggleIngredient}
        {onToggleProcedureLine}
        {onDismissSynthetic}
      />
    {/if}
  </div>
</article>

<style>
  .task-card {
    background: var(--surface);
    border-block-start: 1px solid var(--border);
  }

  .task-card:first-child {
    border-block-start: 0;
  }

  .task-card.is-synthetic {
    background: color-mix(in srgb, var(--surface-subtle) 35%, var(--surface));
  }

  .task-head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
  }

  .task-check-wrap {
    display: inline-grid;
    place-items: center;
    inline-size: 2.75rem;
    min-block-size: 2.75rem;
    margin-block-start: 0.2rem;
    cursor: pointer;
  }

  .task-check-wrap:hover input[type='checkbox']:not(:checked):not(:indeterminate) {
    border-color: var(--accent);
  }

  .task-toggle {
    display: flex;
    align-items: flex-start;
    gap: 0.45rem;
    min-inline-size: 0;
    inline-size: 100%;
    padding: 0.65rem 0.5rem 0.65rem 0.15rem;
    border: 0;
    background: transparent;
    color: var(--ink);
    text-align: left;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .task-toggle:hover {
    background: var(--surface-bright);
  }

  .task-toggle:hover .task-title {
    color: var(--accent);
  }

  .task-toggle:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
    box-shadow: none;
  }

  .chev {
    display: inline-grid;
    place-items: center;
    inline-size: 1.35rem;
    block-size: 1.35rem;
    margin-block-start: 0.1rem;
    color: var(--ink-muted);
    flex-shrink: 0;
    transition: rotate 150ms ease;
  }

  .chev.open {
    rotate: 90deg;
  }

  .task-main {
    display: grid;
    gap: 0.25rem;
    min-inline-size: 0;
    flex: 1;
  }

  .task-top {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.45rem;
  }

  .task-dish {
    font-size: 0.74rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--accent);
  }

  .scale-pill {
    padding: 0.05rem 0.35rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
    color: var(--ink);
    font-size: 0.7rem;
    font-weight: var(--font-body-bold-weight);
  }

  .step-frac {
    font-size: 0.76rem;
    color: var(--ink-muted);
    font-variant-numeric: lining-nums tabular-nums;
    font-feature-settings: 'lnum' 1, 'tnum' 1;
  }

  .task-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: 1.02rem;
    line-height: 1.3;
    color: var(--ink);
    transition: color 120ms ease;
  }

  .task-card.is-done .task-title,
  .task-card.is-done .task-dish {
    text-decoration: line-through;
    color: var(--ink-faint);
  }

  .task-actions {
    display: flex;
    align-items: center;
    gap: 0.1rem;
    padding: 0.35rem 0.4rem 0 0;
  }

  .open-btn {
    min-inline-size: 2.35rem;
    min-block-size: 2.35rem;
    color: var(--ink-muted);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .open-btn {
      min-inline-size: 2.75rem;
      min-block-size: 2.75rem;
    }
  }
</style>
