<script lang="ts">
  /**
   * Popover checklist for adding/removing a recipe across any meal or creating a new meal.
   * Uses native popover="auto" + @supports-gated CSS Anchor Positioning (viewport-aware-dropdowns).
   */
  import {
    cookbook,
    createMealWithRecipe,
    getMealIdsForRecipe,
    notify,
    toggleRecipeInMeal,
  } from '$lib/state/cookbook.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    recipeId: string;
    scale?: number;
  }

  const { recipeId, scale = 1 }: Props = $props();

  const uid = $props.id();
  const popoverId = `add-meal-pop-${uid}`;
  let newMealName = $state('');
  let creating = $state(false);

  const memberIds = $derived(new Set(getMealIdsForRecipe(recipeId)));
  const inAnyMeal = $derived(memberIds.size > 0);

  async function handleToggle(mealId: string): Promise<void> {
    const { added, mealName } = await toggleRecipeInMeal(mealId, recipeId, scale);
    if (mealName) {
      notify(added ? `Added to ${mealName}` : `Removed from ${mealName}`);
    }
  }

  async function handleCreate(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const trimmed = newMealName.trim();
    if (!trimmed || creating) return;
    creating = true;
    try {
      const created = await createMealWithRecipe(trimmed, recipeId, scale);
      newMealName = '';
      notify(`Added to ${created.name}`);
    } finally {
      creating = false;
    }
  }
</script>

<button
  type="button"
  class={['btn', 'btn-sm', inAnyMeal && 'btn-warm']}
  popovertarget={popoverId}
  title="Add to meal"
  onclick={(e) => e.stopPropagation()}
>
  <Icon name={inAnyMeal ? 'check' : 'plus'} size={15} />
  <span>Meal</span>
</button>

<div id={popoverId} popover="auto" class="meal-pop">
  <div class="pop-head">Meals</div>

  {#if cookbook.meals.length > 0}
    <ul class="pop-list">
      {#each cookbook.meals as meal (meal.id)}
        <li>
          <label class="pop-row">
            <input
              type="checkbox"
              checked={memberIds.has(meal.id)}
              onchange={() => handleToggle(meal.id)}
            />
            <span class="pop-name">{meal.name}</span>
            {#if meal.isActive}
              <span class="active-icon" title="Active meal" aria-label="Active meal">
                <Icon name="chef-hat-filled" size={14} />
              </span>
            {/if}
          </label>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="pop-empty">No meals yet.</p>
  {/if}

  <form class="pop-create" onsubmit={handleCreate}>
    <input
      type="text"
      class="field pop-input"
      placeholder="New meal"
      aria-label="New meal name"
      bind:value={newMealName}
    />
    <button
      type="submit"
      class="btn btn-primary btn-sm"
      disabled={!newMealName.trim() || creating}
      aria-label="Create meal and add recipe"
    >
      <Icon name="plus" size={15} />
    </button>
  </form>
</div>

<style>
  .meal-pop {
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    inline-size: min(19rem, calc(100vw - 2rem));
  }

  @supports (position-area: block-end) {
    .meal-pop {
      inset: auto;
      margin: 0.35rem 0;
      position-area: block-end span-inline-start;
      position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
    }
  }

  .pop-head {
    padding: 0.55rem 0.75rem;
    border-block-end: 1px solid var(--border);
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-muted);
  }

  .pop-list {
    list-style: none;
    margin: 0;
    padding: 0.25rem 0;
    max-block-size: 14rem;
    overflow-y: auto;
  }

  .pop-row {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-block-size: 2.5rem;
    padding: 0.35rem 0.75rem;
    cursor: pointer;
  }

  .pop-row:hover {
    background: var(--surface-subtle);
  }

  .pop-row input[type='checkbox'] {
    inline-size: 1.1rem;
    block-size: 1.1rem;
    accent-color: var(--accent);
    flex-shrink: 0;
    cursor: pointer;
  }

  .pop-name {
    flex: 1;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.9rem;
    font-weight: 550;
  }

  .active-icon {
    display: inline-flex;
    color: var(--warm);
    flex-shrink: 0;
  }

  .pop-empty {
    padding: 0.75rem;
    font-size: 0.85rem;
    color: var(--ink-muted);
  }

  .pop-create {
    display: flex;
    gap: 0.35rem;
    padding: 0.55rem 0.65rem;
    border-block-start: 1px solid var(--border);
    background: var(--surface-subtle);
  }

  .pop-input {
    min-block-size: 2.15rem;
    padding: 0.25rem 0.55rem;
    font-size: 0.86rem;
  }
</style>
