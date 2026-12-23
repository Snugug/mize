<script lang="ts">
  import type { Snippet } from 'svelte';
  import {
    formatTimeSpan,
    formatTotalTime,
    scaleYield,
    sumRecipeTimes,
  } from '$lib/nlp';
  import { updateRecipeMeta } from '$lib/state/cookbook.svelte';
  import type { RecipeRecord } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import StarRating from '$components/ui/StarRating.svelte';

  interface Props {
    recipe: RecipeRecord;
    imageUrl?: string;
    scale: number;
    actions?: Snippet;
  }

  const {
    recipe,
    imageUrl,
    scale,
    actions,
  }: Props = $props();

  const totals = $derived(sumRecipeTimes(recipe.groups));
  const totalTime = $derived(formatTotalTime(recipe.groups));
  const hasTimes = $derived(
    Boolean(totals.active || totals.inactive || totals.rest),
  );
  const sourceHref = $derived.by(() => {
    const s = recipe.source.trim();
    return /^https?:\/\//i.test(s) ? s : undefined;
  });
</script>

<header class={['hero', Boolean(imageUrl) && 'has-image']}>
  {#if imageUrl}
    <div class="hero-img">
      <img src={imageUrl} alt={recipe.name} />
    </div>
  {/if}

  <div class="hero-info">
    <div class="title-row">
      <h1>{recipe.name}</h1>
      {#if actions}
        <div class="title-actions">
          {@render actions()}
        </div>
      {/if}
    </div>

    <div class="byline-row">
      <StarRating
        value={recipe.rating}
        size="sm"
        label={`Rate ${recipe.name}`}
        onChange={(next) => updateRecipeMeta(recipe.id, { rating: next })}
      />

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

    <div class="spec-block">
      <div class="meta-row">
        <span class="diff">{recipe.difficulty}</span>
        <span class="dot" aria-hidden="true">·</span>
        <span class="yield tabular">{scaleYield(recipe.yield, scale)}</span>
        {#if totalTime}
          <span class="dot" aria-hidden="true">·</span>
          <span class="total-time tabular">{totalTime}</span>
        {/if}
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
    grid-template-columns: minmax(0, 1fr);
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

  .yield,
  .total-time {
    color: var(--ink-muted);
  }

  .times-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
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
