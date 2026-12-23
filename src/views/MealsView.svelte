<script lang="ts">
  import {
    activateMeal,
    cookbook,
    createMeal,
    notify,
    removeMeal,
  } from '$lib/state/cookbook.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import Icon from '$components/ui/Icon.svelte';

  let newName = $state('');
  let creating = $state(false);

  const recipeNames = $derived(
    new Map(cookbook.recipes.map((r) => [r.id, r.name])),
  );

  const mealRows = $derived(
    cookbook.meals.map((meal) => ({
      meal,
      names: meal.items
        .map((i) => recipeNames.get(i.recipeId))
        .filter((n): n is string => Boolean(n)),
    })),
  );

  async function handleCreate(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (creating) return;
    creating = true;
    try {
      const meal = await createMeal(newName || 'Meal', cookbook.meals.length === 0);
      newName = '';
      notify('Meal created');
      navigate(`/meal/${meal.id}`);
    } finally {
      creating = false;
    }
  }
</script>

<section class="meals-page" aria-label="Meals">
  <header class="head">
    <h1>Meals</h1>
  </header>

  <form class="create-bar" onsubmit={handleCreate}>
    <label class="sr-only" for="new-meal-name">New meal name</label>
    <input
      id="new-meal-name"
      type="text"
      class="field"
      placeholder="Meal name"
      bind:value={newName}
    />
    <button type="submit" class="btn btn-primary" disabled={creating}>
      <Icon name="plus" size={16} />
      <span>Create Meal</span>
    </button>
  </form>

  {#if cookbook.meals.length === 0 && cookbook.ready}
    <div class="empty">
      <p>No meals yet.</p>
    </div>
  {:else}
    <div class="meal-list">
      {#each mealRows as { meal, names } (meal.id)}
        <article class={['meal-card', meal.isActive && 'active']}>
          <div class="meal-main">
            <div class="meal-top">
              <a href={href(`/meal/${meal.id}`)} class="meal-title">
                <h2>{meal.name}</h2>
              </a>
              {#if meal.isActive}
                <span class="active-tag">Active</span>
              {/if}
            </div>

            <p class="meal-sub tabular">
              {names.length} {names.length === 1 ? 'recipe' : 'recipes'}
              {#if names.length > 0}
                · {names.join(', ')}
              {/if}
            </p>
          </div>

          <div class="meal-actions">
            <a href={href(`/meal/${meal.id}`)} class="btn btn-sm">
              <Icon name="utensils" size={15} />
              <span>Cook</span>
            </a>
            <a href={href(`/meal/${meal.id}?mode=shop`)} class="btn btn-sm">
              <Icon name="cart" size={15} />
              <span>Shop</span>
            </a>
            <button
              type="button"
              class={['btn', 'btn-sm', meal.isActive ? 'btn-warm' : 'btn-ghost']}
              aria-pressed={meal.isActive}
              disabled={meal.isActive}
              title="Quick-add recipes to this meal"
              onclick={async () => {
                await activateMeal(meal.id);
                notify(`${meal.name} set active`);
              }}
            >
              Active
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-icon"
              aria-label={`Delete ${meal.name}`}
              title="Delete meal"
              onclick={async () => {
                await removeMeal(meal.id);
                notify('Meal deleted');
              }}
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
        </article>
      {/each}
    </div>
  {/if}
</section>

<style>
  .meals-page {
    display: grid;
    gap: var(--space-4);
  }

  .head h1 {
    font-size: clamp(1.5rem, 3vw, 2rem);
  }

  .create-bar {
    display: flex;
    gap: 0.5rem;
  }

  .create-bar .field {
    flex: 1;
    min-inline-size: 0;
  }

  .meal-list {
    display: grid;
    border-block-start: 1px solid var(--border);
  }

  .meal-card {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-4) 0;
    border-block-end: 1px solid var(--border);
  }

  .meal-main {
    display: grid;
    gap: 0.3rem;
    min-inline-size: 0;
  }

  .meal-top {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.6rem;
  }

  .meal-title {
    color: var(--ink);
    text-decoration: none;
  }

  .meal-title h2 {
    font-size: 1.2rem;
  }

  .meal-title:hover {
    color: var(--accent);
  }

  .active-tag {
    font-size: 0.74rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--warm);
  }

  .meal-sub {
    font-size: 0.88rem;
    color: var(--ink-muted);
  }

  .meal-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .empty {
    padding: 3rem 0;
    text-align: center;
    color: var(--ink-muted);
    border-block: 1px solid var(--border);
  }
</style>
