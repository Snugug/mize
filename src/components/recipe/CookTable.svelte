<script lang="ts">
  /**
   * Grouped side-by-side recipe table following modern-web-guidance: responsive-table.
   * Each step renders as its own semantic <tbody> with a full-width step header row.
   */
  import type { ResolvedCookBlock } from '$lib/recipe/sub-recipes';
  import type { RecipeGroup } from '$lib/types';
  import CookTableRow from './CookTableRow.svelte';
  import SubCookTable from './SubCookTable.svelte';

  interface Props {
    recipeName: string;
    groups: RecipeGroup[];
    blocks?: ResolvedCookBlock[];
    hasSubRecipes?: boolean;
    scale: number;
    checkedIngredientIds: string[];
    checkedGroupIds: string[];
    excludedOptionalGroupIds?: readonly string[];
    onToggleIngredient: (id: string) => void;
    onToggleGroup: (id: string) => void;
    onToggleOptionalGroup?: (groupId: string) => void;
    onOpenSubRecipe?: (recipeId: string, variantId?: string) => void;
  }

  const {
    recipeName,
    groups,
    blocks,
    hasSubRecipes = false,
    scale,
    checkedIngredientIds,
    checkedGroupIds,
    excludedOptionalGroupIds = [],
    onToggleIngredient,
    onToggleGroup,
    onToggleOptionalGroup,
    onOpenSubRecipe,
  }: Props = $props();

  const checkedIngSet = $derived(new Set(checkedIngredientIds));
  const checkedGrpSet = $derived(new Set(checkedGroupIds));
  const excludedSet = $derived(new Set(excludedOptionalGroupIds));
</script>

{#if hasSubRecipes && blocks && onOpenSubRecipe}
  <SubCookTable
    {recipeName}
    {blocks}
    {checkedIngredientIds}
    {checkedGroupIds}
    {excludedOptionalGroupIds}
    {onToggleIngredient}
    {onToggleGroup}
    {onToggleOptionalGroup}
    {onOpenSubRecipe}
  />
{:else}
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
        isLast={idx === groups.length - 1}
        {scale}
        {checkedIngSet}
        checkedStepSet={checkedGrpSet}
        excluded={Boolean(group.optional) && excludedSet.has(group.id)}
        {onToggleIngredient}
        onToggleStepLine={onToggleGroup}
        onToggleOptional={onToggleOptionalGroup
          ? () => onToggleOptionalGroup(group.id)
          : undefined}
      />
    {/each}
  </table>
</div>
{/if}

<style>
  .table-wrapper {
    container-type: inline-size;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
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
    padding: 0.7rem var(--space-4);
    text-align: left;
    font-size: 0.78rem;
    font-weight: var(--font-body-bold-weight);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-muted);
    background: var(--surface-subtle);
    border-block-end: 1.5px solid var(--border-strong);
  }

  .col-ing {
    inline-size: 40%;
  }

  .col-proc {
    inline-size: 60%;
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
