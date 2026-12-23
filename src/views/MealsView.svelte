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

  const recipeIds = $derived(new Set(cookbook.recipes.map((r) => r.id)));

  const mealRows = $derived(
    cookbook.meals.map((meal) => ({
      meal,
      count: meal.items.filter((i) => recipeIds.has(i.recipeId)).length,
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
      {#each mealRows as { meal, count } (meal.id)}
        <article class={['meal-card', meal.isActive && 'active']}>
          <div class="meal-main">
            <h2 class="meal-heading">
              <span
                class={['active-mark', !meal.isActive && 'off']}
                aria-hidden="true"
              >
                <Icon name="flame" size={17} />
              </span>
              <a href={href(`/meal/${meal.id}`)} class="card-link">
                {meal.name}
              </a>
            </h2>

            <p class="meal-sub tabular">
              {count === 0 ? 'No recipes' : `${count} ${count === 1 ? 'recipe' : 'recipes'}`}
            </p>
          </div>

          <div class="meal-actions">
            <a href={href(`/meal/${meal.id}?mode=shop`)} class="btn btn-ghost btn-sm">
              <Icon name="cart" size={15} />
              <span>Shop</span>
            </a>

            <label class="switch-control" title="Active meal">
              <input
                type="checkbox"
                role="switch"
                class="switch-input"
                aria-label={`Set ${meal.name} active`}
                checked={meal.isActive}
                onchange={() => activateMeal(meal.isActive ? null : meal.id)}
              />
              <span class="switch-track" aria-hidden="true"></span>
            </label>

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

  /* Stretched-link clickable row per modern-web-guidance: card */
  .meal-card {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-3);
    border-block-end: 1px solid var(--border);
    transition: background-color 120ms ease;
  }

  .meal-card.active {
    background: color-mix(in srgb, var(--warm-soft) 38%, transparent);
  }

  .meal-card:has(a.card-link:hover) {
    background: var(--surface);
  }

  .meal-card.active:has(a.card-link:hover) {
    background: color-mix(in srgb, var(--warm-soft) 50%, var(--surface));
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
  }

  .meal-card a.card-link::after {
    content: '';
    position: absolute;
    inset: 0;
  }

  /* Elevate only interactive controls above stretched link (never containers) */
  .meal-card a:not(.card-link),
  .meal-card button,
  .meal-card label.switch-control {
    position: relative;
    z-index: 1;
  }

  .meal-main {
    display: grid;
    gap: 0.2rem;
    min-inline-size: 0;
  }

  .meal-heading {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1.15rem;
  }

  .active-mark {
    display: inline-flex;
    color: var(--warm);
    flex-shrink: 0;
  }

  .active-mark.off {
    visibility: hidden;
  }

  .meal-sub {
    font-size: 0.85rem;
    color: var(--ink-muted);
  }

  .meal-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  /* Accessible on/off switch */
  .switch-control {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 2.75rem;
    min-block-size: 2.5rem;
    cursor: pointer;
  }

  .switch-input {
    position: absolute;
    opacity: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    cursor: pointer;
  }

  .switch-track {
    position: relative;
    pointer-events: none;
    inline-size: 2.45rem;
    block-size: 1.35rem;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-strong);
    background: var(--surface-subtle);
    transition: background-color 140ms ease, border-color 140ms ease;
  }

  .switch-track::after {
    content: '';
    position: absolute;
    inset-block-start: 50%;
    inset-inline-start: 0.15rem;
    inline-size: 0.95rem;
    block-size: 0.95rem;
    border-radius: 50%;
    background: var(--ink-muted);
    transform: translateY(-50%);
    transition: transform 140ms ease, background-color 140ms ease;
  }

  .switch-input:checked + .switch-track {
    background: var(--warm-soft);
    border-color: var(--warm);
  }

  .switch-input:checked + .switch-track::after {
    background: var(--warm);
    transform: translate(1.08rem, -50%);
  }

  .switch-input:focus-visible + .switch-track {
    outline: var(--focus-ring);
    outline-offset: 2px;
  }

  .empty {
    padding: 3rem 0;
    text-align: center;
    color: var(--ink-muted);
    border-block: 1px solid var(--border);
  }
</style>
