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
          <span class="source">
            {#if sourceHref}
              <a href={sourceHref} target="_blank" rel="noopener noreferrer">
                <Icon name="link" size={14} />
                <span class="source-text">{recipe.source.replace(/^https?:\/\//i, '')}</span>
              </a>
            {:else}
              <span class="source-text">{recipe.source}</span>
            {/if}
          </span>
        {/if}
      </div>
    {/if}

    <div class="spec-block">
      <div class="meta-row">
        <span class="diff">{recipe.difficulty}</span>
        <span class="dot" aria-hidden="true">·</span>
        <span class="yield tabular">{scaleYield(recipe.yield, scale)}</span>
      </div>

      {#if hasTimes}
        <div class="times-row">
          {#if totals.active}
            <span class="time-item time-active tabular">
              Active {formatTimeSpan(totals.active)}
            </span>
          {/if}
          {#if totals.inactive}
            <span class="time-item time-inactive tabular">
              Inactive {formatTimeSpan(totals.inactive)}
            </span>
          {/if}
          {#if totals.rest}
            <span class="time-item time-rest tabular">
              Rest {formatTimeSpan(totals.rest)}
            </span>
          {/if}
        </div>
      {/if}

      {#if recipe.equipment.length > 0}
        <p class="equip-line">
          <span class="equip-label">Equipment</span>
          <span class="equip-items">{recipe.equipment.join(', ')}</span>
        </p>
      {/if}
    </div>
  </div>
</header>

<style>
  .hero {
    display: grid;
    gap: var(--space-4);
  }

  @media (min-width: 720px) {
    .hero.has-image {
      grid-template-columns: minmax(10rem, 15rem) 1fr;
      align-items: start;
    }
  }

  .hero-img {
    border-radius: var(--radius-md);
    overflow: hidden;
    aspect-ratio: 4 / 3;
    background: var(--surface);
  }

  .hero-img img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

  .hero-info {
    display: grid;
    gap: 0.45rem;
    align-content: start;
    min-inline-size: 0;
  }

  .title-row {
    display: grid;
    gap: 0.5rem 1rem;
    align-items: start;
  }

  @media (min-width: 600px) {
    .title-row {
      grid-template-columns: minmax(0, 1fr) auto;
    }
  }

  .hero-info h1 {
    font-size: clamp(1.55rem, 3.2vw, 2.15rem);
    letter-spacing: -0.015em;
    min-inline-size: 0;
  }

  .title-actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    flex-shrink: 0;
  }

  .byline-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.9rem;
  }

  .dot {
    color: var(--ink-faint);
  }

  .source {
    min-inline-size: 0;
    max-inline-size: 100%;
    font-size: 0.86rem;
    color: var(--ink-muted);
  }

  .source a {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    max-inline-size: 100%;
    color: var(--ink-muted);
  }

  .source-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .spec-block {
    display: grid;
    gap: 0.3rem;
    padding-block-start: 0.55rem;
    margin-block-start: 0.15rem;
    border-block-start: 1px solid var(--border);
  }

  .meta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.45rem;
    font-size: 0.92rem;
    color: var(--ink);
  }

  .diff {
    text-transform: capitalize;
    font-weight: 600;
  }

  .yield {
    color: var(--ink-muted);
  }

  .times-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 1rem;
  }

  .equip-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.45rem;
    font-size: 0.85rem;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  .equip-label {
    font-size: 0.74rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-faint);
  }
</style>
