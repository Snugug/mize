<script lang="ts">
  import {
    formatProcedureText,
    scaleIngredient,
    splitProcedureLines,
  } from '$lib/nlp';
  import type { RecipeGroup } from '$lib/types';
  import CookTableStepHead from './CookTableStepHead.svelte';

  interface Props {
    group: RecipeGroup;
    index: number;
    isLast?: boolean;
    scale: number;
    checkedIngSet: Set<string>;
    checkedStepSet: Set<string>;
    excluded?: boolean;
    subChild?: boolean;
    onToggleIngredient: (id: string) => void;
    onToggleStepLine: (key: string) => void;
    onToggleOptional?: () => void;
  }

  const {
    group,
    index,
    isLast = false,
    scale,
    checkedIngSet,
    checkedStepSet,
    excluded = false,
    subChild = false,
    onToggleIngredient,
    onToggleStepLine,
    onToggleOptional,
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

  const showHeaderRow = $derived(
    Boolean(group.title?.trim()) || hasTimes || Boolean(group.optional),
  );

  const allDone = $derived(
    procedureRows.length > 0 && procedureRows.every((row) => row.checked),
  );
</script>

<tbody class={['step-tbody', allDone && !excluded && 'group-done', excluded && 'group-excluded', subChild && 'is-sub-child']}>
  {#if showHeaderRow}
    <CookTableStepHead
      {group}
      {index}
      {hasTimes}
      {excluded}
      {allDone}
      {isLast}
      {onToggleOptional}
    />
  {/if}

  {#if !excluded}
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
                    {#if row.scaled.quantityText}<strong class="qty tabular fractions">{row.scaled.quantityText}</strong>{' '}{/if}<span>{row.scaled.nameText}</span>{#if row.scaled.prepText}<span class="prep">, {row.scaled.prepText}</span>{/if}{#if row.scaled.alternatives}{#each row.scaled.alternatives as alt}{' '}<em class="or-sep">or</em>{' '}{#if alt.quantityText}<strong class="qty tabular fractions">{alt.quantityText}</strong>{' '}{/if}<span>{alt.nameText}</span>{#if alt.prepText}<span class="prep">, {alt.prepText}</span>{/if}{/each}{/if}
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
                  <span class="row-text proc-line fractions">{step.text}</span>
                </label>
              </li>
            {/each}
          </ul>
        {:else}
          <span class="no-ing">—</span>
        {/if}
      </td>
    </tr>
  {/if}
</tbody>

<style>
  .step-tbody:not(:last-child) .step-body-row td {
    border-block-end: 1px solid var(--border);
  }

  .step-body-row td {
    vertical-align: top;
    padding: var(--space-4);
  }

  .cell-ing {
    border-inline-end: 1px solid var(--border);
  }

  .cell-proc,
  .cell-ing {
    background: var(--surface);
  }

  .step-tbody.is-sub-child .cell-proc,
  .step-tbody.is-sub-child .cell-ing {
    background: color-mix(in srgb, var(--surface-subtle) 24%, var(--surface));
  }

  .step-tbody.is-sub-child :global(.step-head-row th) {
    border-block-end-style: dashed;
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

  .cell-proc .check-row {
    line-height: 1.58;
  }

  input[type='checkbox'] {
    inline-size: var(--cb-size);
    block-size: var(--cb-size);
    margin: 0;
    margin-block-start: calc((1lh - var(--cb-size)) / 2);
    accent-color: var(--accent);
    flex-shrink: 0;
    cursor: pointer;
  }

  .row-text {
    line-height: inherit;
  }

  .proc-line {
    line-height: inherit;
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

  @container (width < 600px) {
    .step-tbody,
    tr,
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
      padding: var(--space-3) var(--space-4);
    }

    .cell-ing {
      position: relative;
      border-inline-end: 0;
      border-block-end: 0;
    }

    .cell-ing::after {
      content: '';
      position: absolute;
      inset-inline: var(--space-4);
      inset-block-end: 0;
      border-block-end: 1.5px dashed var(--border);
      pointer-events: none;
    }

    .cell-ing::before,
    .cell-proc::before {
      content: attr(data-label);
      display: block;
      margin-block-end: 0.5rem;
      font-size: 0.72rem;
      font-weight: var(--font-body-bold-weight);
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--ink-muted);
    }

    .check-row {
      --cb-size: 1.25rem;
      min-block-size: 2.5rem;
      padding-block: 0.35rem;
      align-items: flex-start;
    }
  }
</style>
