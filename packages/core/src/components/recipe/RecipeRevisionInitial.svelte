<script lang="ts">
  /**
   * Renders the initial RecipeRevision snapshot using Mize's Polaroid
   * espresso mini-hero, RecipeMetadata, and 2-column CookTable layout.
   */
  import { formatTimeSpan, scaleIngredient, splitProcedureLines } from '$lib/nlp';
  import { buildStepSnapshotMeta } from '$lib/recipe/history-diff';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import type { RecipeRecord, RecipeRevision } from '$lib/types';
  import RecipeMetadata from './RecipeMetadata.svelte';

  interface Props {
    revision: RecipeRevision;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    missingHashes: Readonly<Record<string, true>>;
  }

  const { revision, recipeMap, missingHashes }: Props = $props();

  const initHash = $derived(revision.snapshot.imageHash);
  const snapshotAsRecipe = $derived<RecipeRecord>({
    id: revision.id,
    updatedAt: revision.savedAt,
    rating: 0,
    favorite: false,
    ...revision.snapshot,
  });
  const initialSteps = $derived(
    revision.snapshot.groups.map((group, idx) => ({
      group,
      idx,
      meta: buildStepSnapshotMeta(group, recipeMap),
      ingredients: group.ingredients.map((ing) => ({
        id: ing.id,
        scaled: scaleIngredient(ing, 1),
      })),
      procLines: splitProcedureLines(group.procedure),
    })),
  );
</script>

<section class="mini-hero on-dark" aria-label="Recipe header">
  <div class="mini-hero-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>
  <div class="mini-hero-inner">
    <div class="mini-hero-info">
      <h2 class="mini-hero-title">{revision.snapshot.name}</h2>
      {#if revision.snapshot.source}
        <p class="mini-hero-source">{revision.snapshot.source}</p>
      {/if}
      <div class="mini-hero-meta">
        <RecipeMetadata recipe={snapshotAsRecipe} scale={1} showEquipment />
      </div>
    </div>
    {#if initHash}
      <div class="photo-box">
        {#if Object.hasOwn(cookbook.imageUrls, initHash)}
          <img
            src={cookbook.imageUrls[initHash]}
            alt={revision.snapshot.name || 'Recipe'}
          />
        {:else if Object.hasOwn(missingHashes, initHash)}
          <span class="photo-missing">Photo unavailable</span>
        {/if}
      </div>
    {/if}
  </div>
  {#if revision.snapshot.variants && revision.snapshot.variants.length > 0}
    <div class="mini-variant-strip">
      {#each revision.snapshot.variants as v (v.id)}
        <span class="mini-variant-pill">{v.name}</span>
      {/each}
    </div>
  {/if}
</section>

<div class="diff-table-wrap">
  <table class="diff-cook-table">
    <caption class="sr-only">Initial recipe steps</caption>
    <thead>
      <tr>
        <th scope="col" class="col-ing">Ingredients</th>
        <th scope="col" class="col-proc">Procedure</th>
      </tr>
    </thead>
    {#each initialSteps as item (item.group.id)}
      <tbody class="diff-tbody">
        <tr class="step-head-row">
          <th scope="colgroup" colspan="2">
            <div class="step-head-inner">
              <div class="step-head-left">
                <span class="step-label">
                  {item.group.title?.trim() || `Step ${item.idx + 1}`}
                </span>
                {#if item.group.optional}
                  <span class="diff-pill pill-move">Optional</span>
                {/if}
              </div>
              {#if item.group.times.active || item.group.times.inactive || item.group.times.rest}
                <div class="step-times">
                  {#if item.group.times.active}
                    <span class="time-item time-active tabular">
                      <strong>Active</strong> {formatTimeSpan(item.group.times.active)}
                    </span>
                  {/if}
                  {#if item.group.times.inactive}
                    <span class="time-item time-inactive tabular">
                      <strong>Inactive</strong> {formatTimeSpan(item.group.times.inactive)}
                    </span>
                  {/if}
                  {#if item.group.times.rest}
                    <span class="time-item time-rest tabular">
                      <strong>Rest</strong> {formatTimeSpan(item.group.times.rest)}
                    </span>
                  {/if}
                </div>
              {/if}
            </div>
          </th>
        </tr>
        {#if item.meta?.subRecipe || item.meta?.makeAhead}
          <tr class="step-meta-row">
            <td colspan="2">
              <dl class="field-changes">
                {#if item.meta.subRecipe}
                  <div class="fc-row"><dt>Sub-recipe</dt><dd>{item.meta.subRecipe}</dd></div>
                {/if}
                {#if item.meta.makeAhead}
                  <div class="fc-row"><dt>Make ahead</dt><dd>{item.meta.makeAhead}</dd></div>
                {/if}
              </dl>
            </td>
          </tr>
        {/if}
        <tr class="step-body-row">
          <td class="cell-ing" data-label="Ingredients">
            {#if item.ingredients.length > 0}
              <ul class="init-ing-list">
                {#each item.ingredients as row (row.id)}
                  <li>
                    {#if row.scaled.quantityText}<strong class="tabular fractions">{row.scaled.quantityText}</strong>{' '}{/if}{row.scaled.nameText}{#if row.scaled.prepText}<span class="prep">, {row.scaled.prepText}</span>{/if}
                  </li>
                {/each}
              </ul>
            {:else}
              <span class="no-ing">—</span>
            {/if}
          </td>
          <td class="cell-proc" data-label="Procedure">
            {#if item.procLines.length > 0}
              <div class="init-proc-lines fractions">
                {#each item.procLines as line, li (li)}
                  <p>{line}</p>
                {/each}
              </div>
            {:else}
              <span class="no-ing">—</span>
            {/if}
          </td>
        </tr>
      </tbody>
    {/each}
  </table>
</div>

<style>
  .mini-hero {
    --ink: var(--spine-ink);
    --ink-muted: var(--spine-muted);
    --ink-faint: var(--spine-muted);
    --border: var(--spine-border);
    background: var(--spine-bg);
    color: var(--spine-ink);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .mini-hero-stripe {
    display: grid;
    grid-template-columns: 30% 42% 28%;
    block-size: 7px;
  }

  .mini-hero-stripe .s1 { background: var(--spine-roast); }
  .mini-hero-stripe .s2 { background: var(--spine-orange); }
  .mini-hero-stripe .s3 { background: var(--spine-gold); }

  .mini-hero-inner {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: var(--space-3);
    padding: 0.9rem var(--space-4);
  }

  .mini-hero-info {
    flex: 1 1 14rem;
    min-inline-size: 0;
    display: grid;
    gap: 0.35rem;
  }

  .mini-hero-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-size: 1.25rem;
    color: var(--spine-ink);
  }

  .mini-hero-source {
    font-size: 0.84rem;
    color: var(--spine-muted);
  }

  .mini-hero-meta {
    padding-block-start: 0.45rem;
    border-block-start: 1px solid var(--spine-border);
  }

  .mini-variant-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    padding: 0.5rem var(--space-4);
    background: var(--spine-surface);
    border-block-start: 1px solid var(--spine-border);
  }

  .mini-variant-pill {
    padding: 0.15rem 0.55rem;
    border: 1px solid var(--spine-border);
    border-radius: var(--radius-pill);
    font-size: 0.78rem;
    color: var(--spine-ink);
  }

  .init-ing-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.25rem;
    font-size: 0.86rem;
    line-height: 1.45;
  }

  .prep { color: var(--ink-muted); }

  .init-proc-lines {
    display: grid;
    gap: 0.45rem;
    font-size: 0.88rem;
    line-height: 1.55;
  }
</style>
