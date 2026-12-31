<script lang="ts">
  /**
   * Seamless inline CookTable for recipes with linked sub-recipes:
   * 1-step sub-recipes look like native Mize steps with a quiet source link;
   * multi-step sub-recipes render a section header + subtly tinted child steps.
   */
  import { formatTimeSpan, splitProcedureLines } from '$lib/nlp';
  import {
    formatScaleBadge,
    type ResolvedCookBlock,
  } from '$lib/recipe/sub-recipes';
  import CookTableRow from './CookTableRow.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import './sub-cook-table.css';

  interface Props {
    recipeName: string;
    blocks: ResolvedCookBlock[];
    checkedIngredientIds: string[];
    checkedGroupIds: string[];
    excludedOptionalGroupIds?: readonly string[];
    onToggleIngredient: (id: string) => void;
    onToggleGroup: (key: string) => void;
    onToggleOptionalGroup?: (groupId: string) => void;
    onOpenSubRecipe: (recipeId: string, variantId?: string) => void;
  }

  const {
    recipeName,
    blocks,
    checkedIngredientIds,
    checkedGroupIds,
    excludedOptionalGroupIds = [],
    onToggleIngredient,
    onToggleGroup,
    onToggleOptionalGroup,
    onOpenSubRecipe,
  }: Props = $props();

  const checkedIngSet = $derived(new Set(checkedIngredientIds));
  const checkedStepSet = $derived(new Set(checkedGroupIds));
  const excludedOptionalSet = $derived(new Set(excludedOptionalGroupIds));

  function isExcluded(block: ResolvedCookBlock): boolean {
    return (
      Boolean(block.group.optional) && excludedOptionalSet.has(block.group.id)
    );
  }

  function showScaleChip(block: ResolvedCookBlock): boolean {
    const refScale = block.ref?.scale ?? 1;
    return (
      Math.abs(block.effectiveScale - 1) > 0.001 ||
      Math.abs(refScale - 1) > 0.001
    );
  }

  function isAllDone(block: ResolvedCookBlock): boolean {
    let total = 0;
    let done = 0;
    for (const s of block.subSteps) {
      const lines = splitProcedureLines(s.group.procedure);
      total += lines.length;
      for (let i = 0; i < lines.length; i += 1) {
        if (checkedStepSet.has(`${s.scopedId}:${i}`)) done += 1;
      }
    }
    return total > 0 && done === total;
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="sub-table-wrap"
  role="region"
  tabindex="0"
  aria-label={`${recipeName} cooking steps`}
>
  <table class="sub-cook-table">
    <caption class="sr-only">{recipeName} grouped ingredients and procedure</caption>
    <colgroup>
      <col class="col-ing" />
      <col class="col-proc" />
    </colgroup>
    <thead>
      <tr>
        <th scope="col" class="col-ing">Ingredients</th>
        <th scope="col" class="col-proc">Procedure</th>
      </tr>
    </thead>

    {#each blocks as block, idx (block.group.id)}
      {#if block.kind === 'inline'}
        <CookTableRow
          group={block.group}
          index={block.parentIndex}
          isLast={idx === blocks.length - 1}
          scale={block.effectiveScale}
          {checkedIngSet}
          {checkedStepSet}
          excluded={isExcluded(block)}
          {onToggleIngredient}
          onToggleStepLine={onToggleGroup}
          onToggleOptional={onToggleOptionalGroup && block.group.optional
            ? () => onToggleOptionalGroup(block.group.id)
            : undefined}
        />
      {:else}
        <tbody class="sub-head-tbody">
          <tr
            class={[
              'sub-head-row',
              isExcluded(block) && 'is-excluded',
              isAllDone(block) && !isExcluded(block) && 'is-done',
              idx === blocks.length - 1 && isExcluded(block) && 'is-last',
            ]}
          >
            <th scope="colgroup" colspan="2">
              <div class="sub-head-inner">
                <div class="sub-head-left">
                  {#if block.group.optional && onToggleOptionalGroup}
                    <label
                      class="sub-opt-check"
                      title={isExcluded(block)
                        ? 'Include optional step'
                        : 'Skip optional step'}
                    >
                      <input
                        type="checkbox"
                        name={`opt-${block.group.id}`}
                        checked={!isExcluded(block)}
                        aria-label={`Include optional step ${block.displayTitle}`}
                        onchange={() => onToggleOptionalGroup(block.group.id)}
                      />
                      <span class="sub-title">{block.displayTitle}</span>
                    </label>
                  {:else}
                    <span class="sub-title">{block.displayTitle}</span>
                  {/if}

                  {#if block.targetRecipe && block.targetDisplayName}
                    <button
                      type="button"
                      class={[
                        'sub-source-link',
                        block.displayTitle === block.targetDisplayName &&
                          'is-icon-only',
                      ]}
                      aria-label={`Open ${block.targetDisplayName}`}
                      title={`Open ${block.targetDisplayName}`}
                      onclick={() =>
                        onOpenSubRecipe(
                          block.targetRecipe!.id,
                          block.ref?.variantId,
                        )}
                    >
                      {#if block.displayTitle !== block.targetDisplayName}
                        <span>{block.targetDisplayName}</span>
                      {/if}
                      <Icon name="link" size={14} />
                    </button>
                  {/if}

                  {#if showScaleChip(block)}
                    <span class="sub-scale-chip tabular">
                      {formatScaleBadge(block.effectiveScale)}
                      {#if block.scaledYieldLabel}· {block.scaledYieldLabel}{/if}
                    </span>
                  {/if}
                </div>

                {#if !isExcluded(block) && block.totalTimes && block.subSteps.length === 1}
                  <div class="sub-head-right">
                    {#if block.totalTimes.active}
                      <span class="time-item time-active tabular">
                        <strong>Active</strong>
                        {formatTimeSpan(block.totalTimes.active)}
                      </span>
                    {/if}
                    {#if block.totalTimes.inactive}
                      <span class="time-item time-inactive tabular">
                        <strong>Inactive</strong>
                        {formatTimeSpan(block.totalTimes.inactive)}
                      </span>
                    {/if}
                    {#if block.totalTimes.rest}
                      <span class="time-item time-rest tabular">
                        <strong>Rest</strong>
                        {formatTimeSpan(block.totalTimes.rest)}
                      </span>
                    {/if}
                  </div>
                {/if}
              </div>
            </th>
          </tr>

          {#if !isExcluded(block) && (block.missing || block.cycleBlocked || block.missingVariant)}
            <tr class="sub-alert-row">
              <td colspan="2">
                <p role="alert">
                  {#if block.missing}Referenced recipe was removed.{:else if block.cycleBlocked}Circular recipe reference blocked.{:else}Referenced variant was removed — showing base recipe.{/if}
                </p>
              </td>
            </tr>
          {/if}
        </tbody>

        {#if !isExcluded(block) && block.subSteps.length > 0}
          {#each block.subSteps as sub, subIdx (sub.scopedId)}
            <CookTableRow
              group={{
                ...sub.group,
                id: sub.scopedId,
                title: block.subSteps.length > 1 ? sub.group.title : undefined,
                times: block.subSteps.length === 1 ? {} : sub.group.times,
                optional: false,
              }}
              index={sub.subIndex}
              subChild={block.subSteps.length > 1}
              isLast={idx === blocks.length - 1 &&
                subIdx === block.subSteps.length - 1}
              scale={sub.effectiveScale}
              {checkedIngSet}
              {checkedStepSet}
              {onToggleIngredient}
              onToggleStepLine={onToggleGroup}
            />
          {/each}
        {/if}
      {/if}
    {/each}
  </table>
</div>
