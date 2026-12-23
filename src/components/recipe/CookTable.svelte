<script lang="ts">
  /**
   * Open editorial grouped recipe table following modern-web-guidance: responsive-table.
   * Each step renders as its own semantic <tbody> with a full-width step header row.
   */
  import type { RecipeGroup } from '$lib/types';
  import CookTableRow from './CookTableRow.svelte';

  interface Props {
    recipeName: string;
    groups: RecipeGroup[];
    scale: number;
    checkedIngredientIds: string[];
    checkedGroupIds: string[];
    onToggleIngredient: (id: string) => void;
    onToggleGroup: (id: string) => void;
  }

  const {
    recipeName,
    groups,
    scale,
    checkedIngredientIds,
    checkedGroupIds,
    onToggleIngredient,
    onToggleGroup,
  }: Props = $props();

  const checkedIngSet = $derived(new Set(checkedIngredientIds));
  const checkedGrpSet = $derived(new Set(checkedGroupIds));
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="table-wrapper"
  role="region"
  tabindex="0"
  aria-label={`${recipeName} cooking steps`}
>
  <table class="cook-table">
    <caption class="sr-only">{recipeName} grouped ingredients and procedure</caption>
    <thead>
      <tr>
        <th scope="col" class="col-ing">Ingredients</th>
        <th scope="col" class="col-proc">Procedure</th>
      </tr>
    </thead>
    {#each groups as group, idx (group.id)}
      <CookTableRow
        {group}
        index={idx}
        {scale}
        {checkedIngSet}
        checkedStepSet={checkedGrpSet}
        {onToggleIngredient}
        onToggleStepLine={onToggleGroup}
      />
    {/each}
  </table>
</div>

<style>
  .table-wrapper {
    container-type: inline-size;
    overflow: auto;
  }

  .cook-table {
    inline-size: 100%;
    border-collapse: separate;
    border-spacing: 0;
  }

  thead th {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    padding: 0.55rem 0;
    text-align: left;
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-faint);
    background: var(--bg);
    border-block-end: 1px solid var(--border-strong);
  }

  .col-ing {
    inline-size: 38%;
    padding-inline-end: var(--space-4);
  }

  .col-proc {
    inline-size: 62%;
    padding-inline-start: var(--space-4);
  }

  @container (width < 600px) {
    .cook-table,
    thead {
      display: block;
    }

    thead {
      display: none;
    }
  }
</style>
