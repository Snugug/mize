<script lang="ts">
  import { cookbook, hasDraft } from '$lib/state/cookbook.svelte';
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
  let selectedEquipment = $state<string[]>([]);
  let sortDim = $state<SortDim>('recent');
  let sortDir = $state<SortDir>('desc');

  function matchesQuery(r: RecipeRecord, q: string): boolean {
    if (!q) return true;
    if (r.name.toLowerCase().includes(q)) return true;
    if (r.source.toLowerCase().includes(q)) return true;
    if (r.equipment.some((eq) => eq.toLowerCase().includes(q))) return true;
    return r.groups.some(
      (g) =>
        g.procedure.toLowerCase().includes(q) ||
        g.ingredients.some((i) => i.raw.toLowerCase().includes(q)),
    );
  }

  function matchesAll(
    r: RecipeRecord,
    opts: {
      ignoreDifficulty?: boolean;
      ignoreRating?: boolean;
      ignoreEquipment?: boolean;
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
    if (!opts.ignoreEquipment && selectedEquipment.length > 0) {
      const rEq = new Set(r.equipment.map((e) => e.toLowerCase()));
      if (!selectedEquipment.some((sel) => rEq.has(sel))) return false;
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

  const equipmentOptions = $derived.by(() => {
    const seen = new Map<string, string>();
    for (const r of cookbook.recipes) {
      for (const eq of r.equipment) {
        const key = eq.trim().toLowerCase();
        if (key && !seen.has(key)) seen.set(key, eq.trim());
      }
    }
    const base = cookbook.recipes.filter((r) =>
      matchesAll(r, { ignoreEquipment: true }),
    );
    return [...seen.entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([value, label]) => ({
        value,
        label,
        disabled: !base.some((r) =>
          r.equipment.some((e) => e.trim().toLowerCase() === value),
        ),
      }));
  });

  const filtered = $derived.by(() => {
    const list = cookbook.recipes.filter((r) => matchesAll(r));
    const dir = sortDir === 'asc' ? 1 : -1;
    return list.toSorted((a, b) => {
      if (sortDim === 'name') return a.name.localeCompare(b.name) * dir;
      if (sortDim === 'rating') {
        return (a.rating - b.rating) * dir || (b.updatedAt - a.updatedAt);
      }
      return (a.updatedAt - b.updatedAt) * dir;
    });
  });

  const hasFilters = $derived(
    Boolean(
      query.trim() ||
        onlyFavorites ||
        difficulty ||
        minRating ||
        selectedEquipment.length > 0,
    ),
  );

  function resetFilters(): void {
    query = '';
    onlyFavorites = false;
    difficulty = '';
    minRating = '';
    selectedEquipment = [];
  }

  function toggleEquipment(val: string): void {
    selectedEquipment = selectedEquipment.includes(val)
      ? selectedEquipment.filter((e) => e !== val)
      : [...selectedEquipment, val];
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
      {selectedEquipment}
      {equipmentOptions}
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
      onToggleEquipment={toggleEquipment}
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
