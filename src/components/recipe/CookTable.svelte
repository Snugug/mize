<script lang="ts">
  /**
   * Grouped side-by-side recipe table following modern-web-guidance: responsive-table.
   * Each step renders as its own semantic <tbody> with a full-width step header row.
   */
  import { setWakeLock, wakeLock } from '$lib/pwa/wakelock.svelte';
  import type { RecipeGroup } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import CookTableRow from './CookTableRow.svelte';

  interface Props {
    recipeName: string;
    groups: RecipeGroup[];
    scale: number;
    checkedIngredientIds: string[];
    checkedGroupIds: string[];
    onToggleIngredient: (id: string) => void;
    onToggleGroup: (id: string) => void;
    onReset: () => void;
  }

  const {
    recipeName,
    groups,
    scale,
    checkedIngredientIds,
    checkedGroupIds,
    onToggleIngredient,
    onToggleGroup,
    onReset,
  }: Props = $props();

  const checkedIngSet = $derived(new Set(checkedIngredientIds));
  const checkedGrpSet = $derived(new Set(checkedGroupIds));
  const hasProgress = $derived(
    checkedIngredientIds.length > 0 || checkedGroupIds.length > 0,
  );
</script>

<div class="cook-bar">
  {#if wakeLock.supported}
    <button
      type="button"
      class={['btn', 'btn-sm', wakeLock.desired && 'btn-warm']}
      aria-pressed={wakeLock.desired}
      title={wakeLock.desired ? 'Allow screen sleep' : 'Keep screen awake while cooking'}
      onclick={() => setWakeLock(!wakeLock.desired)}
    >
      <Icon name="sun" size={15} />
      <span>Keep Awake</span>
    </button>
  {/if}

  <button
    type="button"
    class="btn btn-ghost btn-sm reset-btn"
    disabled={!hasProgress}
    onclick={onReset}
  >
    <Icon name="reset" size={15} />
    <span>Reset</span>
  </button>
</div>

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
  .cook-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-block-size: 2.4rem;
    margin-block-end: var(--space-3);
  }

  .reset-btn:disabled {
    visibility: hidden;
  }

  .table-wrapper {
    container-type: inline-size;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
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
    font-size: 0.8rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-muted);
    background: var(--surface-subtle);
    border-block-end: 1px solid var(--border);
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
