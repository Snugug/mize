<script lang="ts">
  import { cookbook, hasDraft } from '$lib/state/cookbook.svelte';
  import { navigate } from '$lib/state/router.svelte';
  import type { Difficulty } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import RecipeCard from '$components/recipe/RecipeCard.svelte';

  interface Props {
    onOpenSync: () => void;
  }

  const { onOpenSync }: Props = $props();

  let query = $state('');
  let onlyFavorites = $state(false);
  let difficulty = $state<'' | Difficulty>('');
  let minRating = $state(0);
  let sortBy = $state<'recent' | 'name' | 'rating'>('recent');

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const list = cookbook.recipes.filter((r) => {
      if (onlyFavorites && !r.favorite) return false;
      if (difficulty && r.difficulty !== difficulty) return false;
      if (minRating > 0 && r.rating < minRating) return false;
      if (!q) return true;
      if (r.name.toLowerCase().includes(q)) return true;
      if (r.source.toLowerCase().includes(q)) return true;
      if (r.equipment.some((eq) => eq.toLowerCase().includes(q))) return true;
      return r.groups.some(
        (g) =>
          g.procedure.toLowerCase().includes(q) ||
          g.ingredients.some((i) => i.raw.toLowerCase().includes(q)),
      );
    });

    return list.toSorted((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'rating') return b.rating - a.rating || b.updatedAt - a.updatedAt;
      return b.updatedAt - a.updatedAt;
    });
  });
</script>

<section class="library" aria-label="Recipes">
  <header class="head">
    <h1>Recipes</h1>
    <button
      type="button"
      class={['btn', hasDraft('recipe:new') ? 'btn-warm' : 'btn-primary']}
      onclick={() => navigate('/recipe/new')}
    >
      <Icon name={hasDraft('recipe:new') ? 'edit' : 'plus'} size={17} />
      <span>{hasDraft('recipe:new') ? 'Continue Draft' : 'New Recipe'}</span>
    </button>
  </header>

  {#if cookbook.recipes.length > 0}
    <div class="controls">
      <div class="search-box">
        <Icon name="search" size={17} />
        <input
          type="search"
          class="search-input"
          placeholder="Search recipes, ingredients, equipment"
          aria-label="Search recipes"
          bind:value={query}
        />
      </div>

      <div class="filters">
        <button
          type="button"
          class={['btn', 'btn-sm', onlyFavorites && 'btn-warm']}
          aria-pressed={onlyFavorites}
          onclick={() => (onlyFavorites = !onlyFavorites)}
        >
          <Icon name={onlyFavorites ? 'heart-filled' : 'heart'} size={15} />
          <span>Favorites</span>
        </button>

        <select
          class="select-sm"
          aria-label="Difficulty filter"
          bind:value={difficulty}
        >
          <option value="">All levels</option>
          <option value="easy">Easy</option>
          <option value="medium">Medium</option>
          <option value="hard">Hard</option>
        </select>

        <select
          class="select-sm"
          aria-label="Minimum rating filter"
          bind:value={minRating}
        >
          <option value={0}>Any rating</option>
          <option value={3}>3+ stars</option>
          <option value={4}>4+ stars</option>
          <option value={4.5}>4.5+ stars</option>
        </select>

        <select class="select-sm" aria-label="Sort recipes" bind:value={sortBy}>
          <option value="recent">Recent</option>
          <option value="name">A–Z</option>
          <option value="rating">Top rated</option>
        </select>
      </div>
    </div>

    {#if filtered.length > 0}
      <div class="grid">
        {#each filtered as recipe (recipe.id)}
          <RecipeCard {recipe} />
        {/each}
      </div>
    {:else}
      <div class="empty">
        <p>No matching recipes.</p>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => {
            query = '';
            onlyFavorites = false;
            difficulty = '';
            minRating = 0;
          }}
        >
          Clear filters
        </button>
      </div>
    {/if}
  {:else if cookbook.ready}
    <div class="empty">
      <h2>No recipes yet</h2>
      <div class="empty-actions">
        <button
          type="button"
          class="btn btn-primary"
          onclick={() => navigate('/recipe/new')}
        >
          <Icon name="plus" size={17} />
          <span>New Recipe</span>
        </button>
        <button type="button" class="btn" onclick={onOpenSync}>
          <Icon name="sync" size={17} />
          <span>Sync / Import</span>
        </button>
      </div>
    </div>
  {/if}
</section>

<style>
  .library {
    display: grid;
    gap: var(--space-4);
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .head h1 {
    font-size: clamp(1.5rem, 3vw, 2rem);
  }

  .controls {
    display: grid;
    gap: var(--space-3);
  }

  .search-box {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    padding-inline: 0.75rem;
    min-block-size: 2.75rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink-muted);
  }

  .search-box:focus-within {
    outline: var(--focus-ring);
    outline-offset: 1px;
    border-color: var(--accent);
  }

  .search-input {
    flex: 1;
    border: 0;
    background: transparent;
    color: var(--ink);
    min-inline-size: 0;
  }

  .search-input:focus-visible {
    outline: none;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .select-sm {
    min-block-size: 2.25rem;
    padding: 0.25rem 0.65rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.85rem;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 17.5rem), 1fr));
    gap: var(--space-4);
  }

  .empty {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
    padding: 3.5rem var(--space-4);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-lg);
    color: var(--ink-muted);
    text-align: center;
  }

  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    justify-content: center;
  }
</style>
