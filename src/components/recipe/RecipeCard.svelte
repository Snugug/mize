<script lang="ts">
  import {
    formatTimeSpan,
    formatTotalTime,
    scaleYield,
    sumRecipeTimes,
  } from '$lib/nlp';
  import {
    hasAnySubRecipe,
    resolveRecipeWithSubRecipes,
  } from '$lib/recipe/sub-recipes';
  import { cookbook, updateRecipeMeta } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import type { RecipeRecord } from '$lib/types';
  import AddToMealPopover from '$components/recipe/AddToMealPopover.svelte';
  import RecipeCardFooter from '$components/recipe/RecipeCardFooter.svelte';
  import RecipeFallbackArt from '$components/recipe/RecipeFallbackArt.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import StarRating from '$components/ui/StarRating.svelte';

  interface Props {
    recipe: RecipeRecord;
  }

  const { recipe }: Props = $props();

  const imageUrl = $derived(
    recipe.imageHash ? cookbook.imageUrls[recipe.imageHash] : undefined,
  );
  const timeGroups = $derived.by(() => {
    if (!hasAnySubRecipe(recipe)) return recipe.groups;
    const recipeMap = new Map(cookbook.recipes.map((r) => [r.id, r]));
    return resolveRecipeWithSubRecipes(recipe, recipeMap).activeRecipe.groups;
  });
  const totals = $derived(sumRecipeTimes(timeGroups));
  const totalTime = $derived(formatTotalTime(timeGroups));
  const yieldText = $derived(scaleYield(recipe.yield, 1));
  const timeRows = $derived.by(() => {
    const out: Array<[string, string]> = [];
    if (totals.active) out.push(['Active', formatTimeSpan(totals.active)]);
    if (totals.inactive) out.push(['Inactive', formatTimeSpan(totals.inactive)]);
    if (totals.rest) out.push(['Rest', formatTimeSpan(totals.rest)]);
    return out;
  });

  async function handleFav(e: MouseEvent): Promise<void> {
    e.preventDefault();
    e.stopPropagation();
    await updateRecipeMeta(recipe.id, { favorite: !recipe.favorite });
  }
</script>

<article class={['card', timeRows.length === 0 && 'no-spec']}>
  <div class="card-media" aria-hidden="true">
    {#if imageUrl}
      <img src={imageUrl} alt="" loading="lazy" decoding="async" />
    {:else}
      <RecipeFallbackArt recipeId={recipe.id} name={recipe.name} />
    {/if}
  </div>

  <div class="card-top">
    <div class="card-top-inner">
      <div class="card-title-group">
        <h2 class="card-title">
          <a href={href(`/recipe/${recipe.id}`)}>{recipe.name}</a>
        </h2>
        {#if recipe.rating > 0}
          <StarRating
            value={recipe.rating}
            readonly
            size="sm"
            label={`${recipe.name} rating`}
          />
        {/if}
      </div>

      <div class="card-actions">
        <button
          type="button"
          class={['btn', 'btn-ghost', 'btn-icon', 'fav-btn', recipe.favorite && 'active']}
          aria-pressed={recipe.favorite}
          aria-label={`Favorite ${recipe.name}`}
          title="Favorite"
          onclick={handleFav}
        >
          <Icon name={recipe.favorite ? 'heart-filled' : 'heart'} size={18} />
        </button>

        <AddToMealPopover recipeId={recipe.id} />

        <a
          href={href(`/recipe/${recipe.id}?mode=shop`)}
          class="btn btn-ghost btn-icon"
          aria-label={`Shop ${recipe.name}`}
          title="Shop"
        >
          <Icon name="cart" size={18} />
        </a>
      </div>

      {#if recipe.variants?.length}
        <div
          class="card-variants"
          role="group"
          aria-label={`${recipe.name} variants`}
        >
          {#each recipe.variants as v (v.id)}
            <a
              href={href(`/recipe/${recipe.id}?v=${encodeURIComponent(v.id)}`)}
              class="card-variant-chip"
            >
              {v.name}
            </a>
          {/each}
        </div>
      {/if}
    </div>
  </div>

  <RecipeCardFooter
    difficulty={recipe.difficulty}
    {yieldText}
    {totalTime}
    {timeRows}
  />
</article>

<style>
  .card {
    position: relative;
    grid-row: span 4;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: subgrid;
    row-gap: 0;
    margin-block-end: var(--space-4);
    background: var(--surface);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    overflow: clip;
  }

  .card:has(.card-title a:focus-visible) {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .card-media {
    position: relative;
    grid-row: 1;
    inline-size: 100%;
    aspect-ratio: 16 / 10;
    max-block-size: 13.5rem;
    border-block-end: 1.5px solid var(--border-strong);
    overflow: clip;
    background: var(--surface-subtle);
  }

  .card-media img,
  .card-media :global(.fallback-plate) {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    display: block;
  }

  .card-media img {
    object-fit: cover;
  }

  /* Container query lives on the slot so .card stays a true subgrid without layout containment */
  .card-top {
    container: recipe-card / inline-size;
    grid-row: 2;
    min-inline-size: 0;
  }

  .card-top-inner {
    padding: 0.9rem 1rem 0.8rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 0.45rem 0.6rem;
    min-inline-size: 0;
  }

  .card-title-group {
    display: grid;
    gap: 0.35rem;
    min-inline-size: 0;
  }

  .card-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.12rem, 5cqi, 1.35rem);
    line-height: 1.2;
  }

  .card-title a {
    display: block;
    color: var(--ink);
    text-decoration: none;
  }

  .card-title a::after {
    content: '';
    position: absolute;
    inset: 0;
  }

  .card-title a:hover {
    color: var(--accent);
  }

  .card-title a:focus-visible {
    outline: none;
    box-shadow: none;
  }

  /* Never elevate the container so empty space beside chips still opens the base recipe */
  .card-variants {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    padding-block-start: 0.15rem;
  }

  .card-variant-chip {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    min-block-size: 1.65rem;
    padding: 0.1rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink-muted);
    font-size: 0.78rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1.2;
    text-decoration: none;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .card-variant-chip:hover {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }

  .card-actions {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 0.05rem;
    flex-shrink: 0;
  }

  .fav-btn {
    color: var(--ink-muted);
  }

  .fav-btn.active {
    color: var(--favorite);
  }

  .fav-btn.active:hover {
    color: var(--favorite);
    border-color: var(--favorite);
  }

  @container recipe-card (inline-size < 18rem) {
    .card-top-inner {
      grid-template-columns: minmax(0, 1fr);
      padding: 0.8rem 0.85rem 0.7rem;
    }

    .card-actions {
      justify-self: end;
    }
  }

  @container recipe-card (inline-size >= 23rem) {
    .card-top-inner {
      padding: 1.05rem 1.2rem 0.9rem;
      gap: 0.5rem 0.75rem;
    }
  }

  @container recipe-list (inline-size >= 500px) {
    .card {
      grid-row: span 2;
      grid-template-columns: clamp(7.5rem, 22%, 13.5rem) minmax(0, 1fr) clamp(
          6.5rem,
          19%,
          13.5rem
        );
      grid-template-rows: subgrid;
    }

    .card.no-spec {
      grid-template-columns: clamp(7.5rem, 22%, 13.5rem) minmax(0, 1fr);
    }

    .card-media {
      grid-column: 1;
      grid-row: 1 / span 2;
      max-block-size: none;
      block-size: 100%;
      min-block-size: 0;
      border-block-end: 0;
      border-inline-end: 1.5px solid var(--border-strong);
    }

    .card-top {
      grid-column: 2;
      grid-row: 1;
    }

    .card-top-inner {
      padding: 0.85rem 0.9rem 0.75rem 1rem;
      gap: 0.4rem 0.5rem;
    }
  }

  @container recipe-card (inline-size >= 28rem) {
    .card-top-inner {
      padding: 1.05rem 1.35rem 0.9rem 1.5rem;
      gap: 0.5rem 1rem;
    }
  }
</style>
