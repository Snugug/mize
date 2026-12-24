<script lang="ts">
  /**
   * Automatic grouped meal Prep Plan view organized by Day and chronological Work Windows.
   * Restores keyboard focus cleanly after moving or dismissing tasks.
   */
  import { tick } from 'svelte';
  import type { PrepPlan } from '$lib/planner/types';
  import type {
    CookSessionRecord,
    MealStepOverride,
    PrepStrategy,
    RecipeGroup,
    RecipeRecord,
  } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import PrepDaySection from './PrepDaySection.svelte';

  interface Props {
    plan: PrepPlan;
    recipeMap: Map<string, RecipeRecord>;
    sessionsByRecipe: Record<string, CookSessionRecord>;
    checkedSyntheticIds: string[];
    serveDate?: string;
    onStrategyChange: (strategy: PrepStrategy) => void;
    onSetOverride: (taskId: string, next: MealStepOverride | null) => void;
    onDismissSynthetic: (taskId: string) => void;
    onResetPlan: () => void;
    onToggleStepAll: (recipeId: string, group: RecipeGroup, scale: number) => void;
    onToggleIngredient: (recipeId: string, ingredientId: string, scale: number) => void;
    onToggleProcedureLine: (recipeId: string, lineKey: string, scale: number) => void;
    onToggleSynthetic: (taskId: string) => void;
    onOpenRecipe: (recipeId: string) => void;
  }

  const {
    plan,
    recipeMap,
    sessionsByRecipe,
    checkedSyntheticIds,
    serveDate,
    onStrategyChange,
    onSetOverride,
    onDismissSynthetic,
    onResetPlan,
    onToggleStepAll,
    onToggleIngredient,
    onToggleProcedureLine,
    onToggleSynthetic,
    onOpenRecipe,
  }: Props = $props();

  let planRoot = $state<HTMLElement>();
  let resetBtn = $state<HTMLButtonElement>();
  let autoBtn = $state<HTMLButtonElement>();
  let simpleBtn = $state<HTMLButtonElement>();

  const checkedSynSet = $derived(new Set(checkedSyntheticIds));

  async function handleSetOverride(
    taskId: string,
    next: MealStepOverride | null,
  ): Promise<void> {
    onSetOverride(taskId, next);
    await tick();
    const target = planRoot?.querySelector<HTMLButtonElement>(
      `[data-task-tune="${CSS.escape(taskId)}"]`,
    );
    target?.focus();
  }

  async function handleDismissSynthetic(taskId: string): Promise<void> {
    onDismissSynthetic(taskId);
    await tick();
    const firstTune = planRoot?.querySelector<HTMLButtonElement>('[data-task-tune]');
    (firstTune ?? resetBtn)?.focus();
  }
  async function handleResetPlan(): Promise<void> {
    onResetPlan();
    await tick();
    (plan.strategy === 'auto' ? autoBtn : simpleBtn)?.focus();
  }
</script>

<div class="plan-wrap" bind:this={planRoot}>
  <div class="plan-bar">
    <h2 class="plan-title">Prep Plan</h2>

    <div class="plan-controls">
      <button
        bind:this={resetBtn}
        type="button"
        class="btn btn-ghost btn-icon reset-btn"
        aria-label="Reset schedule adjustments"
        title="Reset schedule adjustments"
        disabled={plan.overrideCount === 0}
        onclick={handleResetPlan}
      >
        <Icon name="reset" size={17} />
      </button>

      <div class="seg-group" role="group" aria-label="Schedule mode">
        <button
          bind:this={autoBtn}
          type="button"
          class="seg-btn"
          aria-pressed={plan.strategy === 'auto'}
          onclick={() => onStrategyChange('auto')}
        >
          Auto
        </button>
        <button
          bind:this={simpleBtn}
          type="button"
          class="seg-btn"
          aria-pressed={plan.strategy === 'conservative'}
          onclick={() => onStrategyChange('conservative')}
        >
          Simple
        </button>
      </div>
    </div>
  </div>

  {#if plan.days.length === 0}
    <p class="empty">No steps to plan.</p>
  {:else}
    <div class="day-stack">
      {#each plan.days as day (day.dayOffset)}
        <PrepDaySection
          {day}
          {recipeMap}
          {sessionsByRecipe}
          {checkedSynSet}
          {serveDate}
          onSetOverride={handleSetOverride}
          onDismissSynthetic={handleDismissSynthetic}
          {onToggleStepAll}
          {onToggleIngredient}
          {onToggleProcedureLine}
          {onToggleSynthetic}
          {onOpenRecipe}
        />
      {/each}
    </div>
  {/if}
</div>

<style>
  .plan-wrap {
    display: grid;
    gap: var(--space-4);
  }

  .plan-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }

  .plan-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.35rem, 2.3vw, 1.65rem);
  }

  .plan-controls {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin-inline-start: auto;
  }

  .seg-group {
    display: inline-flex;
    align-items: stretch;
  }

  .seg-btn {
    position: relative;
    min-block-size: 2.35rem;
    padding: 0.3rem 0.7rem;
    border: 1.5px solid var(--border-strong);
    border-radius: 0;
    background: var(--surface);
    color: var(--ink);
    font-size: 0.82rem;
    font-weight: var(--font-body-bold-weight);
    transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
  }

  .seg-btn + .seg-btn {
    margin-inline-start: -1.5px;
  }

  .seg-btn:first-child {
    border-start-start-radius: var(--radius-md);
    border-end-start-radius: var(--radius-md);
  }

  .seg-btn:last-child {
    border-start-end-radius: var(--radius-md);
    border-end-end-radius: var(--radius-md);
  }

  .seg-btn:hover {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .seg-btn[aria-pressed='true'] {
    z-index: 1;
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-ink);
  }

  .reset-btn:disabled {
    visibility: hidden;
  }

  .day-stack {
    display: grid;
    gap: var(--space-4);
  }

  .empty {
    padding: var(--space-5) 0;
    text-align: center;
    color: var(--ink-muted);
    border-block: 1px solid var(--border);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .seg-btn {
      min-block-size: 2.75rem;
    }
  }
</style>
