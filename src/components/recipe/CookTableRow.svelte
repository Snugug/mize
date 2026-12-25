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
</tbody>

<style>
  .step-tbody:not(:last-child) .step-body-row td {
    border-block-end: 1px solid var(--border);
  }

  .step-head-row th {
    padding: 0.6rem var(--space-4);
    text-align: left;
    background: color-mix(in srgb, var(--surface-subtle) 65%, var(--surface));
    color: var(--ink);
    border-block-end: 1px solid var(--border);
    font-weight: var(--font-body-bold-weight);
  }

  .step-head-inner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .step-label {
    font-family: var(--font-title);
    font-size: 1rem;
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-variant-ligatures: common-ligatures discretionary-ligatures contextual;
    font-variant-numeric: ordinal;
    font-feature-settings: var(--font-title-features);
    color: var(--ink);
  }

  .step-times {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.35rem;
    margin-inline-start: auto;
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
      border-block-end: 1px dashed var(--border);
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
