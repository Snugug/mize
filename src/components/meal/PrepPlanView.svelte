<script lang="ts">
  /**
   * Automatic grouped meal Prep Plan view organized by Day and chronological Work Windows.
   * Restores keyboard focus cleanly after moving tasks.
   */
  import { tick } from 'svelte';
  import type { SharedSubBatchInfo } from '$lib/planner/sub-recipes';
  import type { PrepPlan } from '$lib/planner/types';
  import type {
    CookSessionRecord,
    MealStepOverride,
    RecipeGroup,
    RecipeRecord,
  } from '$lib/types';
  import PrepDaySection from './PrepDaySection.svelte';

  interface Props {
    plan: PrepPlan;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    sessionsByRecipe: Record<string, CookSessionRecord>;
    serveDate?: string;
    sharedBatches?: readonly SharedSubBatchInfo[];
    batchShared?: boolean;
    prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>;
    onToggleBatchShared?: (next: boolean) => void;
    onSetOverride: (taskId: string, next: MealStepOverride | null) => void;
    onReorderWindow: (
      windowTaskIds: readonly string[],
      taskId: string,
      direction: 'up' | 'down',
    ) => void;
    onToggleStepAll: (entryKey: string, group: RecipeGroup, scale: number) => void;
    onToggleIngredient: (entryKey: string, ingredientId: string, scale: number) => void;
    onToggleProcedureLine: (entryKey: string, lineKey: string, scale: number) => void;
    onOpenRecipe: (entryKey: string) => void;
  }

  const {
    plan,
    recipeMap,
    sessionsByRecipe,
    serveDate,
    sharedBatches = [],
    batchShared = true,
    prerequisitesByTaskId,
    onToggleBatchShared,
    onSetOverride,
    onReorderWindow,
    onToggleStepAll,
    onToggleIngredient,
    onToggleProcedureLine,
    onOpenRecipe,
  }: Props = $props();

  let planRoot = $state<HTMLElement>();

  async function restoreTaskFocus(taskId: string): Promise<void> {
    await tick();
    const target = planRoot?.querySelector<HTMLButtonElement>(
      `[data-task-tune="${CSS.escape(taskId)}"]`,
    );
    target?.focus();
  }

  async function handleSetOverride(
    taskId: string,
    next: MealStepOverride | null,
  ): Promise<void> {
    onSetOverride(taskId, next);
    await restoreTaskFocus(taskId);
  }

  async function handleReorderWindow(
    windowTaskIds: readonly string[],
    taskId: string,
    direction: 'up' | 'down',
  ): Promise<void> {
    onReorderWindow(windowTaskIds, taskId, direction);
    await restoreTaskFocus(taskId);
  }
</script>

<div class="plan-wrap" bind:this={planRoot}>
  <div class="plan-bar">
    <h2 class="plan-title">Prep Plan</h2>

    {#if sharedBatches.length > 0 && onToggleBatchShared}
      <label class="batch-toggle tabular">
        <input
          type="checkbox"
          checked={batchShared}
          onchange={(e) => onToggleBatchShared(e.currentTarget.checked)}
        />
        <span>
          Combine shared
          {sharedBatches.map((b) => `${b.name} (${b.scaleBadge})`).join(', ')}
        </span>
      </label>
    {/if}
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
          {serveDate}
          {prerequisitesByTaskId}
          onSetOverride={handleSetOverride}
          onReorderWindow={handleReorderWindow}
          {onToggleStepAll}
          {onToggleIngredient}
          {onToggleProcedureLine}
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
    gap: 0.5rem 0.9rem;
  }

  .batch-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-block-size: 2rem;
    font-size: 0.84rem;
    color: var(--ink-muted);
    cursor: pointer;
  }

  .batch-toggle input {
    inline-size: 1rem;
    block-size: 1rem;
    accent-color: var(--accent);
    margin: 0;
  }

  .plan-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.35rem, 2.3vw, 1.65rem);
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
</style>
