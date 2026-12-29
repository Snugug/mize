<script lang="ts">
  /**
   * Framed Polaroid-espresso Day section containing chronological Work Windows and PrepTaskCards.
   */
  import { formatTimeSpan } from '$lib/nlp';
  import { canSwapWindowTasks } from '$lib/planner/mutations';
  import type { PrepDay, PrepTask } from '$lib/planner/types';
  import { isGroupComplete } from '$lib/state/meal-sessions.svelte';
  import type {
    CookSessionRecord,
    MealStepOverride,
    RecipeGroup,
    RecipeRecord,
  } from '$lib/types';
  import PrepTaskCard from './PrepTaskCard.svelte';

  interface Props {
    day: PrepDay;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    sessionsByRecipe: Record<string, CookSessionRecord>;
    serveDate?: string;
    prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>;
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
    day,
    recipeMap,
    sessionsByRecipe,
    serveDate,
    prerequisitesByTaskId,
    onSetOverride,
    onReorderWindow,
    onToggleStepAll,
    onToggleIngredient,
    onToggleProcedureLine,
    onOpenRecipe,
  }: Props = $props();

  function lookupGroup(task: PrepTask): RecipeGroup | undefined {
    return recipeMap
      .get(task.entryKey)
      ?.groups.find((g) => g.id === task.groupId);
  }

  const doneCount = $derived.by(() => {
    let done = 0;
    for (const win of day.windows) {
      for (const task of win.tasks) {
        const group = lookupGroup(task);
        if (
          group &&
          isGroupComplete(group, sessionsByRecipe[task.entryKey]).allDone
        ) {
          done += 1;
        }
      }
    }
    return done;
  });

  const activeText = $derived(
    day.totalActiveMinutes > 0
      ? formatTimeSpan({ minMinutes: day.totalActiveMinutes })
      : '',
  );
</script>

<section class="prep-day" aria-labelledby={`prep-day-${day.dayOffset}`}>
  <header class="day-head on-dark">
    <div class="day-head-left">
      <h3 id={`prep-day-${day.dayOffset}`} class="day-title">
        {day.label}
      </h3>
      {#if day.isoDate}
        <span class="day-rel">{day.relativeLabel}</span>
      {/if}
    </div>

    <div class="day-stats tabular">
      {#if activeText}
        <span class="day-active">{activeText}</span>
        <span class="stat-sep" aria-hidden="true">·</span>
      {/if}
      <span>{doneCount}/{day.taskCount}</span>
    </div>
  </header>

  {#each day.windows as win (win.id)}
    <div class="prep-window">
      {#if win.label}
        <div class="win-head">
          <h4 class="win-title tabular">{win.label}</h4>
        </div>
      {/if}

      <div class="win-tasks">
        {#each win.tasks as task, idx (task.id)}
          <PrepTaskCard
            {task}
            group={lookupGroup(task)}
            session={sessionsByRecipe[task.entryKey]}
            {serveDate}
            canMoveUp={idx > 0 &&
              canSwapWindowTasks(
                win.tasks[idx - 1].id,
                task.id,
                prerequisitesByTaskId,
              )}
            canMoveDown={idx < win.tasks.length - 1 &&
              canSwapWindowTasks(
                task.id,
                win.tasks[idx + 1].id,
                prerequisitesByTaskId,
              )}
            onToggleStepAll={() => {
              const g = lookupGroup(task);
              if (g) onToggleStepAll(task.entryKey, g, task.scale);
            }}
            onToggleIngredient={(ingId) =>
              onToggleIngredient(task.entryKey, ingId, task.scale)}
            onToggleProcedureLine={(lineKey) =>
              onToggleProcedureLine(task.entryKey, lineKey, task.scale)}
            {onSetOverride}
            onMoveOrder={(direction) =>
              onReorderWindow(
                win.tasks.map((t) => t.id),
                task.id,
                direction,
              )}
            {onOpenRecipe}
          />
        {/each}
      </div>
    </div>
  {/each}
</section>

<style>
  .prep-day {
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }

  .day-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 0.85rem;
    padding: 0.65rem var(--space-4);
    background: var(--spine-bg);
    color: var(--spine-ink);
    border-block-end: 1.5px solid var(--border-strong);
  }

  .day-head-left {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.6rem;
  }

  .day-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: 1.12rem;
    color: var(--spine-ink);
  }

  .day-rel {
    font-size: 0.74rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--spine-muted);
  }

  .day-stats {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    color: var(--spine-gold-bright);
    font-variant-numeric: lining-nums tabular-nums;
    font-feature-settings: 'lnum' 1, 'tnum' 1;
  }

  .stat-sep {
    color: var(--spine-muted);
  }

  .prep-window + .prep-window {
    border-block-start: 1.5px solid var(--border);
  }

  .win-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
    padding: 0.45rem var(--space-4);
    background: var(--surface-subtle);
    border-block-end: 1px solid var(--border);
  }

  .win-title {
    font-family: var(--font-body);
    font-size: 0.76rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: var(--ink);
  }

  .win-tasks {
    display: grid;
  }
</style>
