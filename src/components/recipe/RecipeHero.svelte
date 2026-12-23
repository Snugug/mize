<script lang="ts">
  import { formatTimeSpan, scaleYield, sumRecipeTimes } from '$lib/nlp';
  import { updateRecipeMeta } from '$lib/state/cookbook.svelte';
  import { href } from '$lib/state/router.svelte';
  import type { RecipeRecord } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import StarRating from '$components/ui/StarRating.svelte';

  interface Props {
    recipe: RecipeRecord;
    imageUrl?: string;
    scale: number;
    embedded?: boolean;
  }

  const { recipe, imageUrl, scale, embedded = false }: Props = $props();

  const totals = $derived(sumRecipeTimes(recipe.groups));
  const sourceHref = $derived.by(() => {
    const s = recipe.source.trim();
    return /^https?:\/\//i.test(s) ? s : undefined;
  });
</script>

<header class={['hero', Boolean(imageUrl) && !embedded && 'has-image']}>
  {#if imageUrl && !embedded}
    <div class="hero-img">
      <img src={imageUrl} alt={recipe.name} />
    </div>
  {/if}

  <div class="hero-info">
    <div class="title-row">
      {#if embedded}
        <h2>{recipe.name}</h2>
        <a href={href(`/recipe/${recipe.id}`)} class="btn btn-ghost btn-sm">Open</a>
      {:else}
        <h1>{recipe.name}</h1>
      {/if}
    </div>

    {#if recipe.source}
      <p class="source">
        {#if sourceHref}
          <a href={sourceHref} target="_blank" rel="noopener noreferrer">
            <Icon name="link" size={14} />
            <span>{recipe.source.replace(/^https?:\/\//i, '')}</span>
          </a>
        {:else}
          <span>{recipe.source}</span>
        {/if}
      </p>
    {/if}

    <div class="meta-row">
      <span class="chip chip-diff">{recipe.difficulty}</span>
      <span class="chip tabular">{scaleYield(recipe.yield, scale)}</span>
    </div>

    {#if totals.active || totals.inactive || totals.rest}
      <div class="times-row">
        {#if totals.active}
          <span class="chip chip-accent tabular">
            Active {formatTimeSpan(totals.active)}
          </span>
        {/if}
        {#if totals.inactive}
          <span class="chip chip-caution tabular">
            Inactive {formatTimeSpan(totals.inactive)}
          </span>
        {/if}
        {#if totals.rest}
          <span class="chip chip-warm tabular">
            Rest {formatTimeSpan(totals.rest)}
          </span>
        {/if}
      </div>
    {/if}

    {#if !embedded}
      <StarRating
        value={recipe.rating}
        label={`Rate ${recipe.name}`}
        onChange={(next) => updateRecipeMeta(recipe.id, { rating: next })}
      />
    {/if}

    {#if recipe.equipment.length > 0}
      <div class="equip-row" aria-label="Equipment">
        {#each recipe.equipment as eq}
          <span class="chip">{eq}</span>
        {/each}
      </div>
    {/if}
  </div>
</header>

<style>
  .hero {
    display: grid;
    gap: var(--space-4);
  }

  @media (min-width: 720px) {
    .hero.has-image {
      grid-template-columns: minmax(14rem, 22rem) 1fr;
      align-items: start;
    }
  }

  .hero-img {
    border-radius: var(--radius-lg);
    overflow: hidden;
    aspect-ratio: 4 / 3;
    background: var(--surface-subtle);
    border: 1px solid var(--border);
  }

  .hero-img img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

  .hero-info {
    display: grid;
    gap: 0.65rem;
    align-content: start;
  }

  .title-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .hero-info h1 {
    font-size: clamp(1.6rem, 3.5vw, 2.25rem);
  }

  .source a {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.88rem;
    color: var(--ink-muted);
    word-break: break-all;
  }

  .source span {
    font-size: 0.88rem;
    color: var(--ink-muted);
  }

  .meta-row,
  .times-row,
  .equip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
</style>
