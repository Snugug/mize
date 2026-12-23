<script lang="ts">
  import { formatTimeSpan, scaleIngredient } from '$lib/nlp';
  import type { RecipeGroup } from '$lib/types';

  interface Props {
    group: RecipeGroup;
    index: number;
    scale: number;
    done: boolean;
    checkedIngSet: Set<string>;
    onToggleIngredient: (id: string) => void;
    onToggleGroup: (id: string) => void;
  }

  const {
    group,
    index,
    scale,
    done,
    checkedIngSet,
    onToggleIngredient,
    onToggleGroup,
  }: Props = $props();

  const items = $derived(
    group.ingredients.map((ing) => ({
      id: ing.id,
      scaled: scaleIngredient(ing, scale),
      checked: checkedIngSet.has(ing.id),
    })),
  );
</script>

<tr class={[done && 'group-done']}>
  <td class="cell-ing" data-label="Ingredients">
    {#if items.length > 0}
      <ul class="ing-list">
        {#each items as row (row.id)}
          <li class={['ing-item', row.checked && 'checked']}>
            <label class="check-row">
              <input
                type="checkbox"
                checked={row.checked}
                onchange={() => onToggleIngredient(row.id)}
              />
              <span class="ing-text">
                {#if row.scaled.quantityText}
                  <strong class="qty tabular">{row.scaled.quantityText}</strong>
                {/if}
                <span>{row.scaled.nameText}</span>
                {#if row.scaled.prepText}
                  <span class="prep">, {row.scaled.prepText}</span>
                {/if}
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
    <div class="proc-head">
      <label class="step-check">
        <input
          type="checkbox"
          checked={done}
          onchange={() => onToggleGroup(group.id)}
        />
        <span class="step-label">
          {group.title ? `${index + 1}. ${group.title}` : `Step ${index + 1}`}
        </span>
      </label>

      <div class="time-pills">
        {#if group.times.active}
          <span class="chip chip-accent tabular">
            Active {formatTimeSpan(group.times.active)}
          </span>
        {/if}
        {#if group.times.inactive}
          <span class="chip tabular">
            Inactive {formatTimeSpan(group.times.inactive)}
          </span>
        {/if}
        {#if group.times.rest}
          <span class="chip chip-warm tabular">
            Rest {formatTimeSpan(group.times.rest)}
          </span>
        {/if}
      </div>
    </div>

    <p class="proc-text">{group.procedure}</p>
  </td>
</tr>

<style>
  tr:not(:last-child) td {
    border-block-end: 1px solid var(--border);
  }

  td {
    vertical-align: top;
    padding: var(--space-4);
  }

  .cell-ing {
    border-inline-end: 1px solid var(--border);
    background: color-mix(in srgb, var(--surface-subtle) 45%, var(--surface));
  }

  .ing-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.45rem;
  }

  .check-row,
  .step-check {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    cursor: pointer;
    min-block-size: 1.85rem;
  }

  input[type='checkbox'] {
    inline-size: 1.15rem;
    block-size: 1.15rem;
    margin-block-start: 0.2rem;
    accent-color: var(--accent);
    flex-shrink: 0;
    cursor: pointer;
  }

  .ing-text {
    line-height: 1.4;
  }

  .qty {
    color: var(--ink);
    margin-inline-end: 0.25rem;
  }

  .prep {
    color: var(--ink-muted);
  }

  .ing-item.checked .ing-text,
  .ing-item.checked .qty,
  .ing-item.checked .prep {
    text-decoration: line-through;
    color: var(--ink-faint);
  }

  .no-ing {
    color: var(--ink-faint);
  }

  .proc-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-block-end: 0.55rem;
  }

  .step-label {
    font-weight: 700;
    color: var(--ink);
    font-size: 0.95rem;
  }

  .time-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .proc-text {
    white-space: pre-line;
    line-height: 1.6;
    color: var(--ink);
  }

  tr.group-done .proc-text,
  tr.group-done .step-label {
    color: var(--ink-faint);
    text-decoration: line-through;
  }

  @container (width < 600px) {
    tr,
    td {
      display: block;
    }

    tr {
      border-block-end: 1px solid var(--border);
    }

    tr:last-child {
      border-block-end: 0;
    }

    td {
      padding: var(--space-3) var(--space-4);
    }

    .cell-ing {
      border-inline-end: 0;
      border-block-end: 1px dashed var(--border);
    }

    .check-row,
    .step-check {
      min-block-size: 2.5rem;
      align-items: center;
    }

    input[type='checkbox'] {
      inline-size: 1.3rem;
      block-size: 1.3rem;
      margin-block-start: 0;
    }
  }
</style>
