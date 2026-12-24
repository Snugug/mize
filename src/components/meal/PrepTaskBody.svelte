<script lang="ts">
  /**
   * Expanded body for a PrepTaskCard: scaled ingredients + procedure checklist
   * mirroring CookTableRow, or synthetic reminder instruction + dismiss control.
   * Owns container-type: inline-size so parent anchor positioning is unaffected.
   */
  import {
    formatProcedureText,
    scaleIngredient,
    splitProcedureLines,
  } from '$lib/nlp';
  import type { PrepTask } from '$lib/planner/types';
  import type { RecipeGroup } from '$lib/types';

  interface Props {
    task: PrepTask;
    group?: RecipeGroup;
    checkedIngredientIds: string[];
    checkedGroupIds: string[];
    onToggleIngredient: (ingredientId: string) => void;
    onToggleProcedureLine: (lineKey: string) => void;
    onDismissSynthetic: (taskId: string) => void;
  }

  const {
    task,
    group,
    checkedIngredientIds,
    checkedGroupIds,
    onToggleIngredient,
    onToggleProcedureLine,
    onDismissSynthetic,
  }: Props = $props();

  const ingSet = $derived(new Set(checkedIngredientIds));
  const stepSet = $derived(new Set(checkedGroupIds));

  const ingredients = $derived(
    (group?.ingredients ?? []).map((ing) => ({
      id: ing.id,
      scaled: scaleIngredient(ing, task.scale),
      checked: ingSet.has(ing.id),
    })),
  );

  const lines = $derived(
    group
      ? splitProcedureLines(group.procedure).map((text, idx) => {
          const key = `${group.id}:${idx}`;
          return {
            key,
            text: formatProcedureText(text),
            checked: stepSet.has(key),
          };
        })
      : [],
  );
</script>

<div class="body-wrap">
  {#if task.kind === 'synthetic'}
    <div class="synthetic-body">
      <p class="synthetic-text">{task.syntheticInstruction ?? task.title}</p>
      <button
        type="button"
        class="btn btn-sm btn-danger"
        onclick={() => onDismissSynthetic(task.id)}
      >
        Dismiss
      </button>
    </div>
  {:else}
    <div class="body-grid">
      <div class="col col-ing">
        <span class="col-label">Ingredients</span>
        {#if ingredients.length > 0}
          <ul class="check-list">
            {#each ingredients as row (row.id)}
              <li class={['check-item', row.checked && 'checked']}>
                <label class="check-row">
                  <input
                    type="checkbox"
                    name={`prep-ing-${row.id}`}
                    checked={row.checked}
                    onchange={() => onToggleIngredient(row.id)}
                  />
                  <span class="row-text">
                    {#if row.scaled.quantityText}<strong class="qty tabular">{row.scaled.quantityText}</strong>{' '}{/if}<span>{row.scaled.nameText}</span>{#if row.scaled.prepText}<span class="prep">, {row.scaled.prepText}</span>{/if}{#if row.scaled.alternatives}{#each row.scaled.alternatives as alt}{' '}<em class="or-sep">or</em>{' '}{#if alt.quantityText}<strong class="qty tabular">{alt.quantityText}</strong>{' '}{/if}<span>{alt.nameText}</span>{#if alt.prepText}<span class="prep">, {alt.prepText}</span>{/if}{/each}{/if}
                  </span>
                </label>
              </li>
            {/each}
          </ul>
        {:else}
          <span class="none">—</span>
        {/if}
      </div>

      <div class="col col-proc">
        <span class="col-label">Procedure</span>
        {#if lines.length > 0}
          <ul class="check-list">
            {#each lines as step (step.key)}
              <li class={['check-item', step.checked && 'checked']}>
                <label class="check-row">
                  <input
                    type="checkbox"
                    name={`prep-step-${step.key}`}
                    checked={step.checked}
                    onchange={() => onToggleProcedureLine(step.key)}
                  />
                  <span class="row-text proc-line">{step.text}</span>
                </label>
              </li>
            {/each}
          </ul>
        {:else}
          <span class="none">—</span>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .body-wrap {
    container-type: inline-size;
    border-block-start: 1px solid var(--border);
    background: var(--surface);
  }

  .synthetic-body {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: var(--space-3) var(--space-4);
  }

  .synthetic-text {
    color: var(--ink);
    font-size: 0.94rem;
    line-height: 1.5;
  }

  .body-grid {
    display: grid;
    grid-template-columns: 2fr 3fr;
  }

  .col {
    display: grid;
    align-content: start;
    gap: 0.5rem;
    padding: var(--space-3) var(--space-4);
    min-inline-size: 0;
  }

  .col-ing {
    border-inline-end: 1px solid var(--border);
  }

  .col-label {
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--ink-muted);
  }

  .check-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.45rem;
  }

  .check-row {
    --cb-size: 1.1rem;
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    cursor: pointer;
    min-block-size: 1.85rem;
    line-height: 1.48;
  }

  .col-proc .check-row {
    line-height: 1.58;
  }

  .check-row input[type='checkbox'] {
    inline-size: var(--cb-size);
    block-size: var(--cb-size);
    margin: 0;
    margin-block-start: calc((1lh - var(--cb-size)) / 2);
    flex-shrink: 0;
  }

  .row-text {
    line-height: inherit;
  }

  .proc-line {
    color: var(--ink);
  }

  .qty {
    color: var(--ink);
  }

  .prep {
    color: var(--ink-muted);
  }

  .or-sep {
    font-style: italic;
    color: var(--ink-muted);
  }

  .check-item.checked .row-text,
  .check-item.checked .qty,
  .check-item.checked .prep {
    text-decoration: line-through;
    color: var(--ink-faint);
  }

  .none {
    color: var(--ink-faint);
  }

  @container (width < 600px) {
    .body-grid {
      grid-template-columns: minmax(0, 1fr);
    }

    .col-ing {
      border-inline-end: 0;
      border-block-end: 1px dashed var(--border);
    }

    .check-row {
      --cb-size: 1.25rem;
      min-block-size: 2.5rem;
      padding-block: 0.25rem;
    }
  }
</style>
