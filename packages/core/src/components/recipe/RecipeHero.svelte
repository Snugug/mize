<script lang="ts">
  import type { Snippet } from 'svelte';
  import { updateRecipeMeta } from '$lib/state/cookbook.svelte';
  import { formatSourceDisplay } from '$lib/ui/source';
  import type { RecipeRecord, RecipeVariant } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import StarRating from '$components/ui/StarRating.svelte';
  import RecipeMetadata from '$components/recipe/RecipeMetadata.svelte';
  import VariantPicker from '$components/recipe/VariantPicker.svelte';

  interface Props {
    recipe: RecipeRecord;
    imageUrl?: string;
    scale: number;
    variants?: RecipeVariant[];
    activeVariantId?: string;
    onSelectVariant?: (variantId?: string) => void;
    actions?: Snippet;
  }

  const {
    recipe,
    imageUrl,
    scale,
    variants = [],
    activeVariantId,
    onSelectVariant,
    actions,
  }: Props = $props();

  const sourceDisplay = $derived(formatSourceDisplay(recipe.source));
  const variantItems = $derived([
    { id: null, label: recipe.name },
    ...variants.map((v) => ({ id: v.id, label: v.name })),
  ]);
</script>

<header class={['hero', 'on-dark', Boolean(imageUrl) && 'has-image']}>
  <div class="hero-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>

  <div class="hero-inner">
    {#if imageUrl}
      <div class="hero-img" aria-hidden="true">
        <img src={imageUrl} alt="" />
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

        {#if sourceDisplay.label}
          <span class="source">
            {#if sourceDisplay.href}
              <a
                href={sourceDisplay.href}
                target="_blank"
                rel="noopener noreferrer"
                title={sourceDisplay.href}
              >
                <Icon name="link" size={14} />
                <span class="source-text">{sourceDisplay.label}</span>
              </a>
            {:else}
              <span class="source-text">{sourceDisplay.label}</span>
            {/if}
          </span>
        {/if}
      </div>

      <div class="hero-meta">
        <RecipeMetadata {recipe} {scale} showEquipment />
      </div>
    </div>
  </div>

  {#if variants.length > 0 && onSelectVariant}
    <div class="variant-strip">
      <VariantPicker
        items={variantItems}
        activeId={activeVariantId ?? null}
        ariaLabel={`${recipe.name} variants`}
        tone="dark"
        onSelect={(id) => onSelectVariant(id ?? undefined)}
      />
    </div>
  {/if}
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
    position: relative;
    z-index: 2;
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
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
    padding: 1.25rem var(--space-4);
  }

  .hero.has-image .hero-inner {
    min-block-size: clamp(16rem, 42vw, 22rem);
    align-content: end;
    padding: clamp(5rem, 15vw, 7.5rem) var(--space-4) 1.35rem;
  }

  .hero-img {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    background: var(--spine-surface);
  }

  .hero-img img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    display: block;
  }

  .hero-img::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background:
      linear-gradient(
        to top,
        var(--spine-bg) 0%,
        color-mix(in srgb, var(--spine-bg) 94%, transparent) 38%,
        color-mix(in srgb, var(--spine-bg) 52%, transparent) 72%,
        color-mix(in srgb, var(--spine-bg) 14%, transparent) 100%
      ),
      linear-gradient(
        to right,
        color-mix(in srgb, var(--spine-bg) 62%, transparent) 0%,
        color-mix(in srgb, var(--spine-bg) 22%, transparent) 58%,
        transparent 100%
      );
  }

  .hero-info {
    position: relative;
    z-index: 1;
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

  .hero.has-image .hero-meta {
    border-block-start-color: rgb(250 244 232 / 0.24);
  }

  .variant-strip {
    padding: 0.6rem var(--space-4);
    background: var(--spine-surface);
    border-block-start: 1px solid var(--spine-border);
  }
</style>
