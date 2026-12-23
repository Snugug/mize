<script lang="ts">
  import type { Snippet } from 'svelte';
  import { updateRecipeMeta } from '$lib/state/cookbook.svelte';
  import type { RecipeRecord } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import StarRating from '$components/ui/StarRating.svelte';
  import RecipeMetadata from '$components/recipe/RecipeMetadata.svelte';

  interface Props {
    recipe: RecipeRecord;
    imageUrl?: string;
    scale: number;
    actions?: Snippet;
  }

  const { recipe, imageUrl, scale, actions }: Props = $props();

  const sourceHref = $derived.by(() => {
    const s = recipe.source.trim();
    return /^https?:\/\//i.test(s) ? s : undefined;
  });
</script>

<header class={['hero', 'on-dark', Boolean(imageUrl) && 'has-image']}>
  <div class="hero-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>

  <div class="hero-inner">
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

      <div class="hero-meta">
        <RecipeMetadata {recipe} {scale} showEquipment />
      </div>
    </div>

    {#if imageUrl}
      <div class="hero-img">
        <img src={imageUrl} alt={recipe.name} />
      </div>
    {/if}
  </div>
</header>

<style>
  .hero {
    --ink: var(--spine-ink);
    --ink-muted: var(--spine-muted);
    --ink-faint: var(--spine-muted);
    --border: var(--spine-border);
    --link: var(--link-dark);
    background: var(--spine-bg);
    color: var(--spine-ink);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .hero-stripe {
    display: grid;
    grid-template-columns: 30% 42% 28%;
    block-size: 10px;
  }

  .hero-stripe .s1 {
    background: var(--spine-roast);
  }

  .hero-stripe .s2 {
    background: var(--spine-orange);
  }

  .hero-stripe .s3 {
    background: var(--spine-gold);
  }

  .hero-inner {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
    padding: 1.25rem var(--space-4);
  }

  @media (min-width: 720px) {
    .hero.has-image .hero-inner {
      grid-template-columns: minmax(0, 1fr) minmax(10rem, 14.5rem);
      align-items: start;
    }
  }

  .hero-img {
    border-radius: var(--radius-md);
    border: 1.5px solid var(--spine-muted);
    overflow: hidden;
    aspect-ratio: 4 / 3;
    background: var(--spine-surface);
  }

  .hero-img img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

  .hero-info {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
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
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.55rem, 3.2vw, 2.2rem);
    min-inline-size: 0;
    color: var(--spine-ink);
  }

  .title-actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    flex-shrink: 0;
  }

  .title-actions :global(.btn-ghost) {
    color: var(--spine-muted);
  }

  .title-actions :global(.btn-ghost:hover:not(:disabled)) {
    background: var(--spine-surface);
    border-color: var(--spine-border);
    color: var(--spine-ink);
  }

  .byline-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.9rem;
  }

  .source {
    min-inline-size: 0;
    max-inline-size: 100%;
    font-size: 0.86rem;
    color: var(--spine-muted);
  }

  .source a {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    max-inline-size: 100%;
    color: var(--link-dark);
  }

  .source-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hero-meta {
    padding-block-start: 0.6rem;
    margin-block-start: 0.15rem;
    border-block-start: 1px solid var(--spine-border);
  }
</style>
