<script lang="ts">
  import {
    formatTimeSpan,
    formatTotalTime,
    scaleYield,
    sumRecipeTimes,
  } from '$lib/nlp';
  import type { RecipeRecord } from '$lib/types';

  interface Props {
    recipe: RecipeRecord;
    scale?: number;
    showEquipment?: boolean;
  }

  const { recipe, scale = 1, showEquipment = false }: Props = $props();

  const totals = $derived(sumRecipeTimes(recipe.groups));
  const totalTime = $derived(formatTotalTime(recipe.groups));
  const hasTimes = $derived(
    Boolean(totals.active || totals.inactive || totals.rest),
  );
</script>

<div class="spec-block">
  <div class="meta-row">
    <span class="diff">{recipe.difficulty}</span>
    <span class="dot" aria-hidden="true">·</span>
    <span class="yield tabular fractions">{scaleYield(recipe.yield, scale)}</span>
    {#if totalTime}
      <span class="dot" aria-hidden="true">·</span>
      <span class="total-time tabular">{totalTime}</span>
    {/if}
  </div>

  {#if hasTimes}
    <div class="times-row">
      {#if totals.active}
        <span class="time-item time-active tabular">
          <strong>Active</strong> {formatTimeSpan(totals.active)}
        </span>
      {/if}
      {#if totals.inactive}
        <span class="time-item time-inactive tabular">
          <strong>Inactive</strong> {formatTimeSpan(totals.inactive)}
        </span>
      {/if}
      {#if totals.rest}
        <span class="time-item time-rest tabular">
          <strong>Rest</strong> {formatTimeSpan(totals.rest)}
        </span>
      {/if}
    </div>
  {/if}

  {#if showEquipment && recipe.equipment.length > 0}
    <p class="equip-line">
      <span class="equip-label">Equipment</span>
      <span class="equip-items">{recipe.equipment.join(', ')}</span>
    </p>
  {/if}
</div>

<style>
  .spec-block {
    display: grid;
    gap: 0.35rem;
  }

  .meta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.4rem;
    font-size: 0.9rem;
    color: var(--ink);
  }

  .diff {
    text-transform: capitalize;
    font-weight: var(--font-body-bold-weight);
  }

  .dot {
    color: var(--ink-faint);
  }

  .yield,
  .total-time {
    color: var(--ink-muted);
  }

  .times-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .equip-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.45rem;
    font-size: 0.85rem;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  .equip-label {
    font-size: 0.74rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-faint);
  }
</style>
