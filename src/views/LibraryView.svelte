<script lang="ts">
  import {
    hasAnySubRecipe,
    resolveRecipeWithSubRecipes,
  } from '$lib/recipe/sub-recipes';
  import { matchesVariantQuery } from '$lib/recipe/variants';
  import { cookbook, getRecipeEditedAt, hasDraft } from '$lib/state/cookbook.svelte';
  import { navigate } from '$lib/state/router.svelte';
  import type { Difficulty, RecipeRecord } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import RecipeFilterBar from '$components/listing/RecipeFilterBar.svelte';
  import type { SortDim, SortDir } from '$components/listing/SortControl.svelte';
  import RecipeCard from '$components/recipe/RecipeCard.svelte';

  interface Props {
    onOpenSync: () => void;
  }

  const { onOpenSync }: Props = $props();

  let query = $state('');
  let onlyFavorites = $state(false);
  let difficulty = $state<'' | Difficulty>('');
  let minRating = $state<'' | '3' | '4' | '4.5'>('');
  let sortDim = $state<SortDim>('recent');
  let sortDir = $state<SortDir>('desc');

  const recipeMap = $derived(new Map(cookbook.recipes.map((r) => [r.id, r])));

  function matchesQuery(r: RecipeRecord, q: string): boolean {
    if (!q) return true;
    if (r.name.toLowerCase().includes(q)) return true;
    if (r.source.toLowerCase().includes(q)) return true;
    if (r.equipment.some((eq) => eq.toLowerCase().includes(q))) return true;
    if (matchesVariantQuery(r, q)) return true;
    const directMatch = r.groups.some(
      (g) =>
        Boolean(g.title?.toLowerCase().includes(q)) ||
        g.procedure.toLowerCase().includes(q) ||
        g.ingredients.some((i) => i.raw.toLowerCase().includes(q)),
    );
    if (directMatch) return true;
    if (!hasAnySubRecipe(r)) return false;
    const resolved = resolveRecipeWithSubRecipes(r, recipeMap);
    return (
      resolved.allBlocks.some((b) =>
        Boolean(b.targetDisplayName?.toLowerCase().includes(q)),
      ) ||
      resolved.activeRecipe.groups.some(
        (g) =>
          g.procedure.toLowerCase().includes(q) ||
          g.ingredients.some((i) => i.raw.toLowerCase().includes(q)),
      )
    );
  }

  function matchesAll(
    r: RecipeRecord,
    opts: {
      ignoreDifficulty?: boolean;
      ignoreRating?: boolean;
    } = {},
  ): boolean {
    const q = query.trim().toLowerCase();
    if (!matchesQuery(r, q)) return false;
    if (onlyFavorites && !r.favorite) return false;
    if (!opts.ignoreDifficulty && difficulty && r.difficulty !== difficulty) {
      return false;
    }
    if (!opts.ignoreRating && minRating && r.rating < Number(minRating)) {
      return false;
    }
    return true;
  }

  const difficultyDisabled = $derived.by(() => {
    const base = cookbook.recipes.filter((r) =>
      matchesAll(r, { ignoreDifficulty: true }),
    );
    return {
      easy: !base.some((r) => r.difficulty === 'easy'),
      medium: !base.some((r) => r.difficulty === 'medium'),
      hard: !base.some((r) => r.difficulty === 'hard'),
    };
  });

  const ratingDisabled = $derived.by(() => {
    const base = cookbook.recipes.filter((r) =>
      matchesAll(r, { ignoreRating: true }),
    );
    return {
      '3': !base.some((r) => r.rating >= 3),
      '4': !base.some((r) => r.rating >= 4),
      '4.5': !base.some((r) => r.rating >= 4.5),
    };
  });

  const filtered = $derived.by(() => {
    const list = cookbook.recipes.filter((r) => matchesAll(r));
    const dir = sortDir === 'asc' ? 1 : -1;
    return list.toSorted((a, b) => {
      if (sortDim === 'name') return a.name.localeCompare(b.name) * dir;
      if (sortDim === 'rating') {
        return (
          (a.rating - b.rating) * dir ||
          (getRecipeEditedAt(b) - getRecipeEditedAt(a))
        );
      }
      return (getRecipeEditedAt(a) - getRecipeEditedAt(b)) * dir;
    });
  });

  const hasFilters = $derived(
    Boolean(query.trim() || onlyFavorites || difficulty || minRating),
  );

  function resetFilters(): void {
    query = '';
    onlyFavorites = false;
    difficulty = '';
    minRating = '';
  }

  function handleSortDim(next: SortDim): void {
    sortDim = next;
    sortDir = next === 'name' ? 'asc' : 'desc';
  }
</script>

<section class="library" aria-label="Recipes">
  <header class="head">
    <h1>Recipes</h1>
    <button
      type="button"
      class={['btn', hasDraft('recipe:new') ? 'btn-accent-soft' : 'btn-primary']}
      onclick={() => navigate('/recipe/new')}
    >
      <Icon name={hasDraft('recipe:new') ? 'edit' : 'plus'} size={17} />
      <span>{hasDraft('recipe:new') ? 'Continue Draft' : 'New Recipe'}</span>
    </button>
  </header>

  {#if cookbook.recipes.length > 0}
    <RecipeFilterBar
      {query}
      {onlyFavorites}
      {difficulty}
      {minRating}
      {difficultyDisabled}
      {ratingDisabled}
      {sortDim}
      {sortDir}
      shownCount={filtered.length}
      totalCount={cookbook.recipes.length}
      {hasFilters}
      onQuery={(v) => (query = v)}
      onToggleFavorites={() => (onlyFavorites = !onlyFavorites)}
      onDifficulty={(v) => (difficulty = v)}
      onMinRating={(v) => (minRating = v)}
      onSortDim={handleSortDim}
      onToggleSortDir={() => (sortDir = sortDir === 'asc' ? 'desc' : 'asc')}
      onReset={resetFilters}
    />

    {#if filtered.length > 0}
      <div class="grid-wrap">
        <div class="grid">
          {#each filtered as recipe (recipe.id)}
            <RecipeCard {recipe} />
          {/each}
        </div>
      </div>
    {:else}
      <div class="empty">
        <p>No matching recipes.</p>
        <button type="button" class="btn btn-sm" onclick={resetFilters}>
          Reset filters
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
          <span>Sync &amp; Backup</span>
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
    padding-block-end: var(--space-3);
    border-block-end: 2px solid var(--border-strong);
  }

  .head h1 {
    font-size: clamp(1.8rem, 3.4vw, 2.5rem);
  }

  .grid-wrap {
    container: recipe-list / inline-size;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 40rem), 1fr));
    column-gap: var(--space-4);
    row-gap: 0;
    align-items: stretch;
    margin-block-end: calc(-1 * var(--space-4));
  }

  .empty {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
    padding: 3.5rem 0;
    border-block: 1px solid var(--border);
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
