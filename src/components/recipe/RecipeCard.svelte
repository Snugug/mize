<script lang="ts">
  import { cookbook, updateRecipeMeta } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import type { RecipeRecord } from '$lib/types';
  import AddToMealPopover from '$components/recipe/AddToMealPopover.svelte';
  import RecipeMetadata from '$components/recipe/RecipeMetadata.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import StarRating from '$components/ui/StarRating.svelte';

  interface Props {
    recipe: RecipeRecord;
  }

  const { recipe }: Props = $props();

  const imageUrl = $derived(
    recipe.imageHash ? cookbook.imageUrls[recipe.imageHash] : undefined,
  );

  async function handleFav(e: MouseEvent): Promise<void> {
    e.preventDefault();
    e.stopPropagation();
    await updateRecipeMeta(recipe.id, { favorite: !recipe.favorite });
  }
</script>

<article class="card">
  <a
    href={href(`/recipe/${recipe.id}`)}
    class="card-media"
    tabindex="-1"
    aria-hidden="true"
  >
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
        aria-label="Favorite"
        title="Favorite"
        onclick={handleFav}
      >
        <Icon name={recipe.favorite ? 'heart-filled' : 'heart'} size={18} />
      </button>
    </div>

    {#if recipe.rating > 0}
      <div class="card-rating">
        <StarRating
          value={recipe.rating}
          readonly
          size="sm"
          label={`${recipe.name} rating`}
        />
      </div>
    {/if}

    <RecipeMetadata {recipe} scale={1} />

    <div class="card-footer">
      <AddToMealPopover recipeId={recipe.id} />

      <a
        href={href(`/recipe/${recipe.id}?mode=shop`)}
        class="btn btn-ghost btn-icon"
        aria-label="Shop"
        title="Shop"
      >
        <Icon name="cart" size={18} />
      </a>
    </div>
  </div>
</article>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding-block-end: var(--space-4);
    border-block-end: 1px solid var(--border);
  }

  .card-media {
    display: block;
    aspect-ratio: 16 / 10;
    border-radius: var(--radius-md);
    background: var(--surface);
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
    background: var(--surface);
    color: var(--ink-faint);
    font-family: var(--font-serif);
    font-size: 2.4rem;
    font-weight: 700;
  }

  .card-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .card-title {
    font-size: 1.15rem;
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
    margin: -0.35rem -0.4rem 0 0;
    color: var(--ink-faint);
  }

  .fav-btn.active {
    color: var(--accent);
  }

  .card-rating {
    display: flex;
    align-items: center;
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
