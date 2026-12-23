<script lang="ts">
  import { formatTimeSpan, scaleYield, sumRecipeTimes } from '$lib/nlp';
  import {
    cookbook,
    isInActiveMeal,
    notify,
    toggleRecipeInActiveMeal,
    updateRecipeMeta,
  } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import type { RecipeRecord } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import StarRating from '$components/ui/StarRating.svelte';

  interface Props {
    recipe: RecipeRecord;
  }

  const { recipe }: Props = $props();

  const imageUrl = $derived(
    recipe.imageHash ? cookbook.imageUrls[recipe.imageHash] : undefined,
  );
  const inMeal = $derived(isInActiveMeal(recipe.id));
  const totals = $derived(sumRecipeTimes(recipe.groups));
  const totalSummary = $derived.by(() => {
    const parts: string[] = [];
    if (totals.active) parts.push(`Active ${formatTimeSpan(totals.active)}`);
    if (totals.inactive) parts.push(`Inactive ${formatTimeSpan(totals.inactive)}`);
    if (totals.rest) parts.push(`Rest ${formatTimeSpan(totals.rest)}`);
    return parts.join(' · ');
  });

  async function handleFav(e: MouseEvent): Promise<void> {
    e.preventDefault();
    e.stopPropagation();
    await updateRecipeMeta(recipe.id, { favorite: !recipe.favorite });
  }

  async function handleToggleMeal(e: MouseEvent): Promise<void> {
    e.preventDefault();
    e.stopPropagation();
    const added = await toggleRecipeInActiveMeal(recipe.id, 1);
    notify(added ? `Added to Current Meal` : `Removed from Current Meal`);
  }
</script>

<article class="card">
  <a href={href(`/recipe/${recipe.id}`)} class="card-media" tabindex="-1" aria-hidden="true">
    {#if imageUrl}
      <img src={imageUrl} alt="" loading="lazy" decoding="async" />
    {:else}
      <div class="placeholder">
        <span>{recipe.name.slice(0, 1).toUpperCase() || 'R'}</span>
      </div>
    {/if}
  </a>

  <div class="card-body">
    <div class="card-top">
      <h2 class="card-title">
        <a href={href(`/recipe/${recipe.id}`)}>{recipe.name}</a>
      </h2>

      <button
        type="button"
        class={['btn', 'btn-ghost', 'btn-icon', 'fav-btn', recipe.favorite && 'active']}
        aria-pressed={recipe.favorite}
        aria-label={recipe.favorite ? 'Remove favorite' : 'Favorite'}
        title={recipe.favorite ? 'Remove favorite' : 'Favorite'}
        onclick={handleFav}
      >
        <Icon name={recipe.favorite ? 'heart-filled' : 'heart'} size={18} />
      </button>
    </div>

    <div class="card-meta">
      <span class="chip chip-diff">{recipe.difficulty}</span>
      <span class="chip tabular">{scaleYield(recipe.yield, 1)}</span>
      {#if recipe.rating > 0}
        <StarRating value={recipe.rating} readonly size="sm" label={`${recipe.name} rating`} />
      {/if}
    </div>

    {#if totalSummary}
      <p class="card-times tabular">{totalSummary}</p>
    {/if}

    <div class="card-footer">
      <button
        type="button"
        class={['btn', 'btn-sm', inMeal && 'btn-warm']}
        aria-pressed={inMeal}
        title={inMeal ? 'Remove from Current Meal' : 'Add to Current Meal'}
        onclick={handleToggleMeal}
      >
        <Icon name={inMeal ? 'check' : 'plus'} size={15} />
        <span>Meal</span>
      </button>

      <a href={href(`/recipe/${recipe.id}?mode=shop`)} class="btn btn-ghost btn-sm" title="Shop View">
        <Icon name="cart" size={15} />
        <span>Shop</span>
      </a>
    </div>
  </div>
</article>

<style>
  .card {
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    box-shadow: var(--shadow-sm);
    transition: border-color 120ms ease;
  }

  .card:hover {
    border-color: var(--border-strong);
  }

  .card-media {
    display: block;
    aspect-ratio: 16 / 10;
    background: var(--surface-subtle);
    overflow: hidden;
    text-decoration: none;
  }

  .card-media img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

  .placeholder {
    inline-size: 100%;
    block-size: 100%;
    display: grid;
    place-items: center;
    background: linear-gradient(135deg, var(--accent-soft), var(--surface-subtle));
    color: var(--accent);
    font-family: var(--font-serif);
    font-size: 2.5rem;
    font-weight: 700;
  }

  .card-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    padding: var(--space-3) var(--space-4) var(--space-4);
  }

  .card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .card-title {
    font-size: 1.1rem;
    line-height: 1.25;
  }

  .card-title a {
    color: var(--ink);
    text-decoration: none;
  }

  .card-title a:hover {
    color: var(--accent);
  }

  .fav-btn {
    margin: -0.35rem -0.45rem 0 0;
    color: var(--ink-faint);
  }

  .fav-btn.active {
    color: var(--warm);
  }

  .card-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .card-times {
    font-size: 0.82rem;
    color: var(--ink-muted);
  }

  .card-footer {
    margin-block-start: auto;
    padding-block-start: 0.35rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
</style>
