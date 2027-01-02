<script lang="ts">
  /**
   * Renders a RecipeRevision using Mize's real Recipe UI primitives:
   * RecipeMetadata spec-block, CookTable 2-column Ingredients | Procedure table,
   * 1970s autumn time badges, and Variant pills with accessible inline diffs.
   */
  import type { RecipeDiffResult } from '$lib/recipe/history-diff';
  import { cookbook, ensureImageUrl } from '$lib/state/cookbook.svelte';
  import type { RecipeRecord, RecipeRevision } from '$lib/types';
  import RecipeRevisionInitial from './RecipeRevisionInitial.svelte';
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

  const beforePhotoHash = $derived(diff.photoDiff?.beforeHash);
  const afterPhotoHash = $derived(diff.photoDiff?.afterHash);

  const nameDiff = $derived(diff.metaChanges.find((m) => m.field === 'name'));
  const otherMetaDiffs = $derived(
    diff.metaChanges.filter((m) => m.field !== 'name'),
  );
  const hasHeaderDiff = $derived(
    Boolean(nameDiff || otherMetaDiffs.length > 0 || diff.equipmentDiff || diff.photoDiff),
  );
  const isNoteOnly = $derived(
    !diff.isInitial &&
      !hasHeaderDiff &&
      diff.stepChanges.length === 0 &&
      diff.variantChanges.length === 0,
  );
</script>

<div class="rev-diff">
  {#if diff.isInitial}
    <RecipeRevisionInitial {revision} {recipeMap} {missingHashes} />
  {:else if isNoteOnly}
    <p class="note-only">No recipe changes.</p>
  {:else}
    {#if hasHeaderDiff}
      <section class="diff-spec-card" aria-label="Recipe header changes">
        <div class="spec-card-main">
          {#if nameDiff}
            <h2 class="diff-recipe-title">
              {#if nameDiff.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{nameDiff.before}<span class="sr-only">]&nbsp;</span></del>{/if}
              {#if nameDiff.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{nameDiff.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
            </h2>
          {/if}

          {#if otherMetaDiffs.length > 0}
            <div class="spec-meta-diffs">
              {#each otherMetaDiffs as m (m.field)}
                <div class="spec-meta-item">
                  <span class="spec-key">{m.label}</span>
                  <span class="spec-val">
                    {#if m.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{m.before}<span class="sr-only">]&nbsp;</span></del>{/if}
                    {#if m.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{m.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
                  </span>
                </div>
              {/each}
            </div>
          {/if}

          {#if diff.equipmentDiff}
            <div class="equip-diff-row">
              <span class="spec-key">Equipment</span>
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
            </div>
          {/if}
        </div>

        {#if diff.photoDiff}
          <div class="photo-compare">
            {#if beforePhotoHash}
              <figure class="photo-fig">
                <div class="photo-box box-del">
                  {#if Object.hasOwn(cookbook.imageUrls, beforePhotoHash)}
                    <img
                      src={cookbook.imageUrls[beforePhotoHash]}
                      alt={diff.photoDiff.kind === 'removed'
                        ? 'Removed recipe version'
                        : 'Previous recipe version'}
                    />
                  {:else if Object.hasOwn(missingHashes, beforePhotoHash)}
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
                  {#if Object.hasOwn(cookbook.imageUrls, afterPhotoHash)}
                    <img
                      src={cookbook.imageUrls[afterPhotoHash]}
                      alt={diff.photoDiff.kind === 'added'
                        ? 'Added recipe version'
                        : 'Updated recipe version'}
                    />
                  {:else if Object.hasOwn(missingHashes, afterPhotoHash)}
                    <span class="photo-missing">Photo unavailable</span>
                  {/if}
                </div>
                <figcaption>
                  {diff.photoDiff.kind === 'added' ? 'Added' : 'After'}
                </figcaption>
              </figure>
            {/if}
          </div>
        {/if}
      </section>
    {/if}

    {#if diff.stepChanges.length > 0}
      <div class="diff-table-wrap">
        <table class="diff-cook-table">
          <caption class="sr-only">Changed cooking steps</caption>
          <thead>
            <tr>
              <th scope="col" class="col-ing">Ingredients</th>
              <th scope="col" class="col-proc">Procedure</th>
            </tr>
          </thead>
          {#each diff.stepChanges as step, i (`${i}:${step.groupId}:${step.kind}`)}
            <RecipeStepDiffCard {step} />
          {/each}
        </table>
      </div>
    {/if}

    {#if diff.variantChanges.length > 0}
      <div class="var-stack">
        {#each diff.variantChanges as v (`${v.variantId}:${v.kind}`)}
          <section class="var-card" aria-label={`Variant ${v.name}`}>
            <header class="var-head">
              <h3 class="var-title">{v.name}</h3>
              {#if v.kind === 'added'}
                <span class="var-badge-add">Added variant</span>
              {:else if v.kind === 'removed'}
                <span class="var-badge-del">Removed variant</span>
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
            {#if v.stepChanges.length > 0}
              <div class="diff-table-wrap">
                <table class="diff-cook-table">
                  <caption class="sr-only">{v.name} step changes</caption>
                  <thead>
                    <tr>
                      <th scope="col" class="col-ing">Ingredients</th>
                      <th scope="col" class="col-proc">Procedure</th>
                    </tr>
                  </thead>
                  {#each v.stepChanges as vs, i (`${i}:${vs.groupId}:${vs.kind}`)}
                    <RecipeStepDiffCard step={vs} />
                  {/each}
                </table>
              </div>
            {/if}
          </section>
        {/each}
      </div>
    {/if}
  {/if}
</div>
