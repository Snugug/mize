<script lang="ts">
  import { formatMealDateTimeSummary } from '$lib/planner/datetime';
  import {
    cookbook,
    createMeal,
    removeMeal,
  } from '$lib/state/cookbook.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import Icon from '$components/ui/Icon.svelte';

  let newName = $state('');
  let creating = $state(false);

  const mealRows = $derived(
    cookbook.meals.map((meal) => ({
      meal,
      when: formatMealDateTimeSummary(meal.serveDate, meal.serveTime),
    })),
  );

  async function handleCreate(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (creating) return;
    creating = true;
    try {
      const meal = await createMeal(newName || 'Meal');
      newName = '';
      navigate(`/meal/${meal.id}`);
    } finally {
      creating = false;
    }
  }
</script>

<section class="meals-page" aria-label="Meals">
  <header class="head">
    <h1>Meals</h1>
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
        <span>New Meal</span>
      </button>
    </form>
  </header>

  {#if cookbook.meals.length === 0 && cookbook.ready}
    <div class="empty">
      <p>No meals yet.</p>
    </div>
  {:else}
    <div class="meal-list">
      {#each mealRows as { meal, when } (meal.id)}
        <article class="meal-card">
          <div class="meal-main">
            <h2 class="meal-heading">
              <a href={href(`/meal/${meal.id}`)} class="card-link">
                {meal.name}
              </a>
            </h2>
            {#if when}
              <span class="meal-when tabular">{when}</span>
            {/if}
          </div>

          <div class="meal-actions">
            <a
              href={href(`/meal/${meal.id}?mode=plan`)}
              class="btn btn-ghost btn-icon"
              aria-label={`Prep Plan for ${meal.name}`}
              title="Prep Plan"
            >
              <Icon name="checklist" size={18} />
            </a>

            <a
              href={href(`/meal/${meal.id}?mode=shop`)}
              class="btn btn-ghost btn-icon"
              aria-label={`Grocery List for ${meal.name}`}
              title="Grocery List"
            >
              <Icon name="cart" size={18} />
            </a>

            <button
              type="button"
              class="btn btn-ghost btn-icon"
              aria-label={`Delete ${meal.name}`}
              title="Delete meal"
              onclick={() => removeMeal(meal.id)}
            >
              <Icon name="trash" size={17} />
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

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    padding-block-end: var(--space-3);
    border-block-end: 2px solid var(--border-strong);
  }

  .head h1 {
    font-size: clamp(1.8rem, 3.4vw, 2.5rem);
  }

  .create-bar {
    display: flex;
    flex: 0 1 22rem;
    gap: 0.5rem;
    min-inline-size: 0;
  }

  .create-bar .field {
    flex: 1;
    min-inline-size: 0;
  }

  .meal-list {
    display: grid;
    gap: var(--space-3);
  }

  /* Stretched-link Band & Spine meal row */
  .meal-card {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 1rem 1.25rem;
    background: var(--surface);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    transition: background-color 120ms ease, border-color 120ms ease;
  }

  .meal-card:has(a.card-link:hover) {
    background: var(--surface-bright);
    border-color: var(--accent);
  }

  .meal-card:has(a.card-link:hover) a.card-link {
    color: var(--accent);
  }

  .meal-card:has(a.card-link:focus-visible) {
    outline: var(--focus-ring);
    outline-offset: -2px;
  }

  .meal-card a.card-link {
    color: var(--ink);
    text-decoration: none;
  }

  .meal-card a.card-link:focus-visible {
    outline: none;
    box-shadow: none;
  }

  .meal-card a.card-link::after {
    content: '';
    position: absolute;
    inset: 0;
  }

  /* Elevate only interactive controls above stretched link (never containers) */
  .meal-card a:not(.card-link),
  .meal-card button {
    position: relative;
    z-index: 1;
  }

  .meal-main {
    display: grid;
    gap: 0.2rem;
    min-inline-size: 0;
  }

  .meal-heading {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: 1.15rem;
  }

  .meal-when {
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    color: var(--ink-muted);
  }

  .meal-actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  .empty {
    padding: 3rem 0;
    text-align: center;
    color: var(--ink-muted);
    border-block: 1px solid var(--border);
  }
</style>
