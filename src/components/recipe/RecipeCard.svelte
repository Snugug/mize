<script lang="ts">
  import {
    formatTimeSpan,
    formatTotalTime,
    scaleYield,
    sumRecipeTimes,
  } from '$lib/nlp';
  import { cookbook, updateRecipeMeta } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import type { RecipeRecord } from '$lib/types';
  import AddToMealPopover from '$components/recipe/AddToMealPopover.svelte';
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
  const totals = $derived(sumRecipeTimes(recipe.groups));
  const totalTime = $derived(formatTotalTime(recipe.groups));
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

  <div class="card-body">
    <div class="card-top">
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
        <AddToMealPopover recipeId={recipe.id} />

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

        <a
          href={href(`/recipe/${recipe.id}?mode=shop`)}
          class="btn btn-ghost btn-icon"
          aria-label={`Shop ${recipe.name}`}
          title="Shop"
        >
          <Icon name="cart" size={18} />
        </a>
      </div>
    </div>

    <div class="card-ledger">
      <div class="ledger-cell">
        <span class="ledger-k">Difficulty</span>
        <span class="ledger-v diff">{recipe.difficulty}</span>
      </div>
      <div class="ledger-cell">
        <span class="ledger-k">Yield</span>
        <span class="ledger-v tabular">{scaleYield(recipe.yield, 1)}</span>
      </div>
      {#if totalTime}
        <div class="ledger-cell">
          <span class="ledger-k">Total Time</span>
          <span class="ledger-v tabular">{totalTime}</span>
        </div>
      {/if}
    </div>
  </div>

  {#if timeRows.length > 0}
    <dl class="card-spec" aria-label="Cooking times">
      {#each timeRows as [label, val] (label)}
        <div class="spec-row">
          <dt>{label}</dt>
          <dd class="tabular">{val}</dd>
        </div>
      {/each}
    </dl>
  {/if}
</article>

<style>
  .card {
    position: relative;
    display: grid;
    grid-template-columns: 13.5rem minmax(0, 1fr) 13.5rem;
    background: var(--surface);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
  }

  .card.no-spec {
    grid-template-columns: 13.5rem minmax(0, 1fr);
  }

  .card:has(.card-title a:focus-visible) {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .card-media {
    block-size: 100%;
    min-block-size: 9.25rem;
    border-inline-end: 1.5px solid var(--border-strong);
    overflow: hidden;
    background: var(--surface-subtle);
  }

  .card-media img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

  .card-body {
    display: grid;
    grid-template-rows: 1fr auto;
    min-inline-size: 0;
  }

  .card-top {
    padding: 1.05rem 1.35rem 0.9rem 1.5rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 0.5rem 1rem;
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
    font-size: clamp(1.18rem, 1.8vw, 1.42rem);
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

  .card-actions {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 0.1rem;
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

  .card-ledger {
    display: flex;
    flex-wrap: wrap;
    border-block-start: 1px solid var(--border);
  }

  .ledger-cell {
    flex: 1 1 auto;
    display: grid;
    gap: 0.1rem;
    padding: 0.55rem 1.25rem;
    border-inline-end: 1px solid var(--border);
    min-inline-size: 6.5rem;
  }

  .ledger-cell:first-child {
    padding-inline-start: 1.5rem;
  }

  .ledger-cell:last-child {
    border-inline-end: 0;
  }

  .ledger-k {
    font-size: 0.62rem;
    font-weight: var(--font-body-bold-weight);
    letter-spacing: 0.08em;
    line-height: 1.15;
    text-transform: uppercase;
    color: var(--ink-faint);
  }

  .ledger-v {
    font-size: 0.88rem;
    color: var(--ink);
    line-height: 1.3;
  }

  .diff {
    text-transform: capitalize;
    font-weight: var(--font-body-bold-weight);
  }

  /* Polaroid-style dark espresso timing specification strip */
  .card-spec {
    margin: 0;
    padding: 0.55rem 1.05rem;
    background: var(--spine-bg);
    color: var(--spine-ink);
    display: grid;
    grid-template-rows: repeat(3, minmax(0, 1fr));
  }

  .spec-row {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.08rem;
    padding-block: 0.2rem;
    border-block-end: 1px solid var(--spine-border);
    font-size: 0.76rem;
  }

  .spec-row:last-child {
    border-block-end: 0;
  }

  .spec-row dt {
    font-size: 0.62rem;
    font-weight: var(--font-body-bold-weight);
    letter-spacing: 0.08em;
    line-height: 1.15;
    text-transform: uppercase;
    color: var(--spine-muted);
  }

  .spec-row dd {
    margin: 0;
    font-weight: var(--font-body-bold-weight);
    color: var(--spine-gold-bright);
    line-height: 1.18;
  }

  @media (max-width: 900px) {
    .card,
    .card.no-spec {
      grid-template-columns: minmax(0, 1fr);
    }

    .card-media {
      inline-size: 100%;
      block-size: 11.5rem;
      min-block-size: 0;
      border-inline-end: 0;
      border-block-end: 1.5px solid var(--border-strong);
    }

    .card-top {
      padding: 1rem 1.15rem 0.8rem;
    }

    .ledger-cell {
      padding: 0.55rem 1rem;
    }

    .ledger-cell:first-child {
      padding-inline-start: 1.15rem;
    }

    .card-spec {
      grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
      grid-template-rows: auto;
      gap: 0.4rem 1rem;
      padding: 0.75rem 1.15rem;
    }

    .spec-row {
      border-block-end: 0;
      padding-block-end: 0;
    }
  }
</style>
