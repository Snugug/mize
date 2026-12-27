<script lang="ts">
  /**
   * Accessible semantic diff view for a RecipeRevision: metadata, equipment,
   * lazy-loaded fixed-box photo thumbnails, base steps, variants, and initial summary.
   */
  import { scaleYield } from '$lib/nlp';
  import {
    buildStepSnapshotMeta,
    type RecipeDiffResult,
  } from '$lib/recipe/history-diff';
  import { cookbook, ensureImageUrl } from '$lib/state/cookbook.svelte';
  import type { RecipeRecord, RecipeRevision } from '$lib/types';
  import RecipeStepDiffCard from './RecipeStepDiffCard.svelte';
  import './recipe-revision-diff.css';

  interface Props {
    revision: RecipeRevision;
    diff: RecipeDiffResult;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
  }

  const { revision, diff, recipeMap }: Props = $props();

  let missingHashes = $state<Record<string, true>>({});

  $effect(() => {
    let aborted = false;
    const hashes = new Set<string>();
    if (diff.isInitial && revision.snapshot.imageHash) {
      hashes.add(revision.snapshot.imageHash);
    }
    if (diff.photoDiff?.beforeHash) hashes.add(diff.photoDiff.beforeHash);
    if (diff.photoDiff?.afterHash) hashes.add(diff.photoDiff.afterHash);

    for (const hash of hashes) {
      if (Object.hasOwn(cookbook.imageUrls, hash) || Object.hasOwn(missingHashes, hash)) {
        continue;
      }
      void ensureImageUrl(hash)
        .catch(() => undefined)
        .then((url) => {
          if (aborted || url) return;
          missingHashes = { ...missingHashes, [hash]: true };
        });
    }
    return () => {
      aborted = true;
    };
  });

  const initHash = $derived(revision.snapshot.imageHash);
  const beforePhotoHash = $derived(diff.photoDiff?.beforeHash);
  const afterPhotoHash = $derived(diff.photoDiff?.afterHash);
  const initialSteps = $derived(
    diff.isInitial
      ? revision.snapshot.groups.map((group, idx) => ({
          group,
          idx,
          meta: buildStepSnapshotMeta(group, recipeMap),
        }))
      : [],
  );

  const isNoteOnly = $derived(
    !diff.isInitial &&
      diff.metaChanges.length === 0 &&
      !diff.equipmentDiff &&
      !diff.photoDiff &&
      diff.stepChanges.length === 0 &&
      diff.variantChanges.length === 0,
  );
</script>

<div class="rev-diff">
  {#if diff.isInitial}
    <section class="diff-sec">
      <h3 class="sec-label">Details</h3>
      <dl class="init-meta">
        <div><dt>Name</dt><dd>{revision.snapshot.name}</dd></div>
        {#if revision.snapshot.source}
          <div><dt>Source</dt><dd>{revision.snapshot.source}</dd></div>
        {/if}
        <div>
          <dt>Yield</dt>
          <dd class="fractions">{scaleYield(revision.snapshot.yield, 1)}</dd>
        </div>
        <div><dt>Difficulty</dt><dd class="cap">{revision.snapshot.difficulty}</dd></div>
        {#if revision.snapshot.equipment.length > 0}
          <div>
            <dt>Equipment</dt>
            <dd>{revision.snapshot.equipment.join(', ')}</dd>
          </div>
        {/if}
      </dl>

      {#if initHash}
        <div class="photo-box">
          {#if cookbook.imageUrls[initHash]}
            <img src={cookbook.imageUrls[initHash]} alt={revision.snapshot.name || 'Recipe'} />
          {:else if missingHashes[initHash]}
            <span class="photo-missing">Photo unavailable</span>
          {/if}
        </div>
      {/if}
    </section>

    <section class="diff-sec">
      <h3 class="sec-label">Steps</h3>
      {#each initialSteps as item (item.group.id)}
        <article class="init-step">
          <h4>
            {item.group.title?.trim() || `Step ${item.idx + 1}`}{#if item.group.optional}{' '}<span class="opt-tag">Optional</span>{/if}
          </h4>
          {#if item.meta && (item.meta.subRecipe || item.meta.times || item.meta.makeAhead)}
            <dl class="init-meta">
              {#if item.meta.subRecipe}
                <div><dt>Sub-recipe</dt><dd>{item.meta.subRecipe}</dd></div>
              {/if}
              {#if item.meta.times}
                <div><dt>Times</dt><dd>{item.meta.times}</dd></div>
              {/if}
              {#if item.meta.makeAhead}
                <div><dt>Make ahead</dt><dd>{item.meta.makeAhead}</dd></div>
              {/if}
            </dl>
          {/if}
          {#if item.group.ingredients.length > 0}
            <ul class="init-ings">
              {#each item.group.ingredients as ing, i (i)}
                <li>{ing.raw}</li>
              {/each}
            </ul>
          {/if}
          {#if item.group.procedure.trim()}
            <p class="init-proc">{item.group.procedure}</p>
          {/if}
        </article>
      {/each}
    </section>

    {#if revision.snapshot.variants && revision.snapshot.variants.length > 0}
      <section class="diff-sec">
        <h3 class="sec-label">Variants</h3>
        <ul class="plain-list">
          {#each revision.snapshot.variants as v (v.id)}
            <li>{v.name}</li>
          {/each}
        </ul>
      </section>
    {/if}
  {:else if isNoteOnly}
    <p class="note-only">No recipe fields changed.</p>
  {:else}
    {#if diff.metaChanges.length > 0}
      <section class="diff-sec">
        <h3 class="sec-label">Details</h3>
        <dl class="meta-diffs">
          {#each diff.metaChanges as m (m.field)}
            <div class="meta-row">
              <dt>{m.label}</dt>
              <dd>
                {#if m.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{m.before}<span class="sr-only">]&nbsp;</span></del>{/if}
                {#if m.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{m.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
              </dd>
            </div>
          {/each}
        </dl>
      </section>
    {/if}

    {#if diff.photoDiff}
      <section class="diff-sec">
        <h3 class="sec-label">Photo</h3>
        <div class="photo-compare">
          {#if beforePhotoHash}
            <figure class="photo-fig">
              <div class="photo-box box-del">
                {#if cookbook.imageUrls[beforePhotoHash]}
                  <img
                    src={cookbook.imageUrls[beforePhotoHash]}
                    alt={diff.photoDiff.kind === 'removed'
                      ? 'Removed recipe version'
                      : 'Previous recipe version'}
                  />
                {:else if missingHashes[beforePhotoHash]}
                  <span class="photo-missing">Photo unavailable</span>
                {/if}
              </div>
              <figcaption>
                {diff.photoDiff.kind === 'removed' ? 'Removed' : 'Before'}
              </figcaption>
            </figure>
          {/if}
          {#if afterPhotoHash}
            <figure class="photo-fig">
              <div class="photo-box box-add">
                {#if cookbook.imageUrls[afterPhotoHash]}
                  <img
                    src={cookbook.imageUrls[afterPhotoHash]}
                    alt={diff.photoDiff.kind === 'added'
                      ? 'Added recipe version'
                      : 'Updated recipe version'}
                  />
                {:else if missingHashes[afterPhotoHash]}
                  <span class="photo-missing">Photo unavailable</span>
                {/if}
              </div>
              <figcaption>
                {diff.photoDiff.kind === 'added' ? 'Added' : 'After'}
              </figcaption>
            </figure>
          {/if}
        </div>
      </section>
    {/if}

    {#if diff.equipmentDiff}
      <section class="diff-sec">
        <h3 class="sec-label">Equipment</h3>
        <ul class="chip-diffs">
          {#each diff.equipmentDiff.removed as item (item)}
            <li class="eq-del">
              <span aria-hidden="true">− </span>
              <span><span class="sr-only">Removed:&nbsp;</span>{item}</span>
            </li>
          {/each}
          {#each diff.equipmentDiff.added as item (item)}
            <li class="eq-add">
              <span aria-hidden="true">+ </span>
              <span><span class="sr-only">Added:&nbsp;</span>{item}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if diff.stepChanges.length > 0}
      <section class="diff-sec">
        <h3 class="sec-label">Steps</h3>
        <div class="step-stack">
          {#each diff.stepChanges as step, i (`${i}:${step.groupId}:${step.kind}`)}
            <RecipeStepDiffCard {step} headingLevel={4} />
          {/each}
        </div>
      </section>
    {/if}

    {#if diff.variantChanges.length > 0}
      <section class="diff-sec">
        <h3 class="sec-label">Variants</h3>
        <div class="step-stack">
          {#each diff.variantChanges as v (`${v.variantId}:${v.kind}`)}
            <article class="var-card">
              <header class="var-head">
                <h4 class="var-title">{v.name}</h4>
                {#if v.kind === 'added'}
                  <span class="var-badge-add">Added</span>
                {:else if v.kind === 'removed'}
                  <span class="var-badge-del">Removed</span>
                {/if}
              </header>
              {#if v.nameChange}
                <p class="var-line">
                  <del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{v.nameChange.before}<span class="sr-only">]&nbsp;</span></del>
                  <ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{v.nameChange.after}<span class="sr-only">]&nbsp;</span></ins>
                </p>
              {/if}
              {#if v.equipmentDiff}
                <ul class="chip-diffs">
                  {#each v.equipmentDiff.removed as eq (eq)}
                    <li class="eq-del">
                      <span aria-hidden="true">− </span>
                      <span><span class="sr-only">Removed:&nbsp;</span>{eq}</span>
                    </li>
                  {/each}
                  {#each v.equipmentDiff.added as eq (eq)}
                    <li class="eq-add">
                      <span aria-hidden="true">+ </span>
                      <span><span class="sr-only">Added:&nbsp;</span>{eq}</span>
                    </li>
                  {/each}
                </ul>
              {/if}
              {#each v.skippedChanges as sc, i (i)}
                <p class="var-line">
                  {sc.kind === 'skipped' ? 'Skipped' : 'Restored'}: {sc.stepLabel}
                </p>
              {/each}
              {#each v.anchorChanges as ac, i (i)}
                <p class="var-line">
                  {ac.stepLabel}: {ac.beforeAnchor}<span aria-hidden="true"> → </span><span class="sr-only">&nbsp;to&nbsp;</span>{ac.afterAnchor}
                </p>
              {/each}
              {#each v.stepChanges as vs, i (`${i}:${vs.groupId}:${vs.kind}`)}
                <RecipeStepDiffCard step={vs} headingLevel={5} />
              {/each}
            </article>
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</div>
