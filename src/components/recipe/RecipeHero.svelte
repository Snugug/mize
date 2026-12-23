<script lang="ts">
  import type { Snippet } from 'svelte';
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
    actions?: Snippet;
  }

  const {
    recipe,
    imageUrl,
    scale,
    embedded = false,
    actions,
  }: Props = $props();

  const totals = $derived(sumRecipeTimes(recipe.groups));
  const hasTimes = $derived(
    Boolean(totals.active || totals.inactive || totals.rest),
  );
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
        {#if actions}
          <div class="title-actions">
            {@render actions()}
          </div>
        {/if}
      {/if}
    </div>

    {#if !embedded || recipe.source}
      <div class="byline-row">
        {#if !embedded}
          <StarRating
            value={recipe.rating}
            size="sm"
            label={`Rate ${recipe.name}`}
            onChange={(next) => updateRecipeMeta(recipe.id, { rating: next })}
          />
        {/if}

        {#if recipe.source}
          {#if !embedded}
            <span class="byline-dot" aria-hidden="true">·</span>
          {/if}
          <span class="source">
            {#if sourceHref}
              <a href={sourceHref} target="_blank" rel="noopener noreferrer">
                <Icon name="link" size={14} />
                <span>{recipe.source.replace(/^https?:\/\//i, '')}</span>
              </a>
            {:else}
              <span>{recipe.source}</span>
            {/if}
          </span>
        {/if}
      </div>
    {/if}

    <div class={['meta-band', recipe.equipment.length > 0 && 'has-equip']}>
      <div class="meta-primary">
        <div class="meta-row">
          <span class="chip chip-diff">{recipe.difficulty}</span>
          <span class="chip tabular">{scaleYield(recipe.yield, scale)}</span>
        </div>

        {#if hasTimes}
          <div class="times-row">
            {#if totals.active}
              <span class="chip chip-active tabular">
                Active {formatTimeSpan(totals.active)}
              </span>
            {/if}
            {#if totals.inactive}
              <span class="chip chip-caution tabular">
                Inactive {formatTimeSpan(totals.inactive)}
              </span>
            {/if}
            {#if totals.rest}
              <span class="chip chip-rest tabular">
                Rest {formatTimeSpan(totals.rest)}
              </span>
            {/if}
          </div>
        {/if}
      </div>

      {#if recipe.equipment.length > 0}
        <div class="equip-zone" aria-label="Equipment">
          <Icon name="utensils" size={15} />
          <span class="equip-list">{recipe.equipment.join(' · ')}</span>
        </div>
      {/if}
    </div>
  </div>
</header>

<style>
  .hero {
    display: grid;
    gap: var(--space-3);
  }

  @media (min-width: 720px) {
    .hero.has-image {
      grid-template-columns: minmax(10rem, 14.5rem) 1fr;
      align-items: start;
      gap: var(--space-4);
    }
  }

  .hero-img {
    border-radius: var(--radius-md);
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
    gap: 0.55rem;
    align-content: start;
    min-inline-size: 0;
  }

  .title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.5rem 0.75rem;
  }

  .hero-info h1 {
    font-size: clamp(1.45rem, 3vw, 2rem);
    min-inline-size: 0;
  }

  .title-actions {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    flex-shrink: 0;
  }

  .byline-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem 0.6rem;
    min-block-size: 1.4rem;
  }

  .byline-dot {
    color: var(--ink-faint);
  }

  .source {
    min-inline-size: 0;
    font-size: 0.85rem;
    color: var(--ink-muted);
  }

  .source a {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    color: var(--ink-muted);
    word-break: break-word;
  }

  .meta-band {
    display: grid;
    gap: 0.5rem 1rem;
    padding: 0.6rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  @media (min-width: 720px) {
    .meta-band.has-equip {
      grid-template-columns: auto minmax(0, 1fr);
      align-items: center;
    }
  }

  .meta-primary {
    display: grid;
    gap: 0.4rem;
  }

  .meta-row,
  .times-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .equip-zone {
    display: flex;
    align-items: flex-start;
    gap: 0.45rem;
    font-size: 0.84rem;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  @media (min-width: 720px) {
    .equip-zone {
      padding-inline-start: 1rem;
      border-inline-start: 1px solid var(--border);
    }
  }

  .equip-list {
    min-inline-size: 0;
  }
</style>
