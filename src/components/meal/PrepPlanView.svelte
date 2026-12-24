<script lang="ts">
  /**
   * Automatic grouped meal Prep Plan view organized by Day and chronological Work Windows.
   * Restores keyboard focus cleanly after moving tasks.
   */
  import { tick } from 'svelte';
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
    recipeMap: Map<string, RecipeRecord>;
    sessionsByRecipe: Record<string, CookSessionRecord>;
    serveDate?: string;
    serveTime?: string;
    onSetOverride: (taskId: string, next: MealStepOverride | null) => void;
    onToggleStepAll: (recipeId: string, group: RecipeGroup, scale: number) => void;
    onToggleIngredient: (recipeId: string, ingredientId: string, scale: number) => void;
    onToggleProcedureLine: (recipeId: string, lineKey: string, scale: number) => void;
    onOpenRecipe: (recipeId: string) => void;
  }

  const {
    plan,
    recipeMap,
    sessionsByRecipe,
    serveDate,
    serveTime,
    onSetOverride,
    onToggleStepAll,
    onToggleIngredient,
    onToggleProcedureLine,
    onOpenRecipe,
  }: Props = $props();

  let planRoot = $state<HTMLElement>();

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
</script>

<div class="plan-wrap" bind:this={planRoot}>
  <div class="plan-bar">
    <h2 class="plan-title">Prep Plan</h2>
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
          {serveTime}
          onSetOverride={handleSetOverride}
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
