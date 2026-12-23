<script lang="ts">
  import {
    formatProcedureText,
    formatTimeSpan,
    scaleIngredient,
    splitProcedureLines,
  } from '$lib/nlp';
  import type { RecipeGroup } from '$lib/types';

  interface Props {
    group: RecipeGroup;
    index: number;
    scale: number;
    checkedIngSet: Set<string>;
    checkedStepSet: Set<string>;
    onToggleIngredient: (id: string) => void;
    onToggleStepLine: (key: string) => void;
  }

  const {
    group,
    index,
    scale,
    checkedIngSet,
    checkedStepSet,
    onToggleIngredient,
    onToggleStepLine,
  }: Props = $props();

  const items = $derived(
    group.ingredients.map((ing) => ({
      id: ing.id,
      scaled: scaleIngredient(ing, scale),
      checked: checkedIngSet.has(ing.id),
    })),
  );

  const procedureRows = $derived(
    splitProcedureLines(group.procedure).map((text, lineIdx) => {
      const key = `${group.id}:${lineIdx}`;
      return {
        key,
        text: formatProcedureText(text),
        checked: checkedStepSet.has(key),
      };
    }),
  );

  const hasTimes = $derived(
    Boolean(group.times.active || group.times.inactive || group.times.rest),
  );

  const showHeaderRow = $derived(Boolean(group.title?.trim()) || hasTimes);

  const allDone = $derived(
    procedureRows.length > 0 && procedureRows.every((row) => row.checked),
  );
</script>

<tbody class={['step-tbody', allDone && 'group-done']}>
  {#if showHeaderRow}
    <tr class="step-head-row">
      <th scope="colgroup" colspan="2">
        <div class="step-head-inner">
          {#if group.title?.trim()}
            <span class="step-label">{group.title.trim()}</span>
          {:else}
            <span class="step-label sr-only">Step {index + 1}</span>
          {/if}

          {#if hasTimes}
            <div class="step-times">
              {#if group.times.active}
                <span class="time-item time-active tabular">
                  Active {formatTimeSpan(group.times.active)}
                </span>
              {/if}
              {#if group.times.inactive}
                <span class="time-item time-inactive tabular">
                  Inactive {formatTimeSpan(group.times.inactive)}
                </span>
              {/if}
              {#if group.times.rest}
                <span class="time-item time-rest tabular">
                  Rest {formatTimeSpan(group.times.rest)}
                </span>
              {/if}
            </div>
          {/if}
        </div>
      </th>
    </tr>
  {/if}

  <tr class="step-body-row">
    <td class="cell-ing" data-label="Ingredients">
      {#if items.length > 0}
        <ul class="check-list">
          {#each items as row (row.id)}
            <li class={['check-item', row.checked && 'checked']}>
              <label class="check-row">
                <input
                  type="checkbox"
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
        <span class="no-ing">—</span>
      {/if}
    </td>

    <td class="cell-proc" data-label="Procedure">
      {#if procedureRows.length > 0}
        <ul class="check-list">
          {#each procedureRows as step (step.key)}
            <li class={['check-item', step.checked && 'checked']}>
              <label class="check-row">
                <input
                  type="checkbox"
                  checked={step.checked}
                  onchange={() => onToggleStepLine(step.key)}
                />
                <span class="row-text proc-line">{step.text}</span>
              </label>
            </li>
          {/each}
        </ul>
      {:else}
        <span class="no-ing">—</span>
      {/if}
    </td>
  </tr>
</tbody>

<style>
  .step-tbody:not(:last-child) .step-body-row td {
    border-block-end: 1px solid var(--border);
  }

  .step-head-row th {
    padding: var(--space-4) 0 0.45rem;
    text-align: left;
    font-weight: 700;
    border-block-end: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }

  .step-head-inner {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .step-label {
    font-family: var(--font-serif);
    font-size: 1.05rem;
    font-weight: 700;
    color: var(--ink);
  }

  .step-times {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 0.9rem;
  }

  .step-body-row td {
    vertical-align: top;
    padding: var(--space-3) 0 var(--space-4);
  }

  .cell-ing {
    padding-inline-end: var(--space-4);
    border-inline-end: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }

  .cell-proc {
    padding-inline-start: var(--space-4);
  }

  .check-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.45rem;
  }

  .check-row {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    cursor: pointer;
    min-block-size: 1.85rem;
  }

  input[type='checkbox'] {
    inline-size: 1.1rem;
    block-size: 1.1rem;
    margin-block-start: 0.22rem;
    accent-color: var(--accent);
    flex-shrink: 0;
    cursor: pointer;
  }

  .row-text {
    line-height: 1.48;
  }

  .proc-line {
    line-height: 1.58;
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

  .no-ing {
    color: var(--ink-faint);
  }

  .step-tbody.group-done .step-label {
    color: var(--ink-faint);
    text-decoration: line-through;
  }

  @container (width < 600px) {
    .step-tbody,
    tr,
    th,
    td {
      display: block;
    }

    .step-tbody:not(:last-child) {
      border-block-end: 1px solid var(--border);
    }

    .step-tbody:not(:last-child) .step-body-row td {
      border-block-end: 0;
    }

    .step-body-row td {
      padding: var(--space-3) 0;
    }

    .cell-ing {
      padding-inline-end: 0;
      border-inline-end: 0;
      border-block-end: 1px dashed var(--border);
    }

    .cell-proc {
      padding-inline-start: 0;
    }

    .check-row {
      min-block-size: 2.5rem;
      align-items: center;
    }

    input[type='checkbox'] {
      inline-size: 1.25rem;
      block-size: 1.25rem;
      margin-block-start: 0;
    }
  }
</style>
