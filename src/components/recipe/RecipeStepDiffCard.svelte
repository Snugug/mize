<script lang="ts">
  /**
   * Accessible semantic diff card for a single base or variant step
   * (added, removed, reordered, or modified with collapsed ingredients and inline word diffs).
   */
  import {
    collapseUnchangedIngredientDiffs,
    type StepDiff,
  } from '$lib/recipe/history-diff';

  interface Props {
    step: StepDiff;
    headingLevel?: 4 | 5;
  }

  const { step, headingLevel = 4 }: Props = $props();

  const collapsedIngredients = $derived(
    collapseUnchangedIngredientDiffs(step.ingredientDiffs),
  );
  const hasMoved = $derived(
    step.stepNumberBefore !== undefined && step.stepNumberAfter !== undefined,
  );
</script>

<article class={['step-diff', `kind-${step.kind}`]}>
  <header class="step-diff-head">
    {#if headingLevel === 5}
      <h5 class="step-diff-title">{step.title}</h5>
    {:else}
      <h4 class="step-diff-title">{step.title}</h4>
    {/if}
    <span class="step-diff-tags">
      {#if step.kind === 'added'}
        <span class="diff-pill pill-add">Added</span>
      {:else if step.kind === 'removed'}
        <span class="diff-pill pill-del">Removed</span>
      {/if}
      {#if hasMoved}
        <span class="diff-pill pill-move tabular">
          Step {step.stepNumberBefore}<span aria-hidden="true"> → </span><span class="sr-only">&nbsp;to&nbsp;</span>{step.stepNumberAfter}
        </span>
      {/if}
    </span>
  </header>

  {#if (step.kind === 'added' || step.kind === 'removed') && step.snapshotMeta}
    <dl class="field-changes">
      {#if step.snapshotMeta.subRecipe}
        <div class="fc-row"><dt>Sub-recipe</dt><dd>{step.snapshotMeta.subRecipe}</dd></div>
      {/if}
      {#if step.snapshotMeta.optional}
        <div class="fc-row"><dt>Optional</dt><dd>Optional step</dd></div>
      {/if}
      {#if step.snapshotMeta.times}
        <div class="fc-row"><dt>Times</dt><dd>{step.snapshotMeta.times}</dd></div>
      {/if}
      {#if step.snapshotMeta.makeAhead}
        <div class="fc-row"><dt>Make ahead</dt><dd>{step.snapshotMeta.makeAhead}</dd></div>
      {/if}
    </dl>
  {/if}

  {#if step.kind === 'added' && step.addedSnapshot}
    {#if step.addedSnapshot.ingredients.length > 0}
      <ul class="ing-list">
        {#each step.addedSnapshot.ingredients as ing, i (i)}
          <li class="ing-row row-add">
            <span class="marker" aria-hidden="true">+</span>
            <span><span class="sr-only">Added:&nbsp;</span>{ing.raw}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if step.addedSnapshot.procedure.trim()}
      <p class="proc-block block-add">
        <span class="sr-only">Added procedure:&nbsp;</span>{step.addedSnapshot.procedure}
      </p>
    {/if}
  {:else if step.kind === 'removed' && step.removedSnapshot}
    {#if step.removedSnapshot.ingredients.length > 0}
      <ul class="ing-list">
        {#each step.removedSnapshot.ingredients as ing, i (i)}
          <li class="ing-row row-del">
            <span class="marker" aria-hidden="true">−</span>
            <span><span class="sr-only">Removed:&nbsp;</span>{ing.raw}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if step.removedSnapshot.procedure.trim()}
      <p class="proc-block block-del">
        <span class="sr-only">Removed procedure:&nbsp;</span>{step.removedSnapshot.procedure}
      </p>
    {/if}
  {:else if step.kind === 'modified'}
    {#if step.titleChange || step.optionalChange || step.makeAheadChange || step.timesChange || step.subRecipeChange}
      <dl class="field-changes">
        {#if step.titleChange}
          <div class="fc-row">
            <dt>Title</dt>
            <dd>
              {#if step.titleChange.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{step.titleChange.before}<span class="sr-only">]&nbsp;</span></del>{/if}
              {#if step.titleChange.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{step.titleChange.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
            </dd>
          </div>
        {/if}
        {#if step.optionalChange}
          <div class="fc-row">
            <dt>Optional</dt>
            <dd>{step.optionalChange.after ? 'Marked optional' : 'Marked required'}</dd>
          </div>
        {/if}
        {#if step.timesChange}
          <div class="fc-row">
            <dt>Times</dt>
            <dd>
              {#if step.timesChange.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{step.timesChange.before}<span class="sr-only">]&nbsp;</span></del>{/if}
              {#if step.timesChange.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{step.timesChange.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
            </dd>
          </div>
        {/if}
        {#if step.makeAheadChange}
          <div class="fc-row">
            <dt>Make ahead</dt>
            <dd>
              {#if step.makeAheadChange.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{step.makeAheadChange.before}<span class="sr-only">]&nbsp;</span></del>{/if}
              {#if step.makeAheadChange.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{step.makeAheadChange.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
            </dd>
          </div>
        {/if}
        {#if step.subRecipeChange}
          <div class="fc-row">
            <dt>Sub-recipe</dt>
            <dd>
              {#if step.subRecipeChange.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{step.subRecipeChange.before}<span class="sr-only">]&nbsp;</span></del>{/if}
              {#if step.subRecipeChange.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{step.subRecipeChange.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
            </dd>
          </div>
        {/if}
      </dl>
    {/if}

    {#if collapsedIngredients.length > 0}
      <ul class="ing-list">
        {#each collapsedIngredients as item, i (i)}
          {#if item.kind === 'collapsed'}
            <li class="ing-row row-collapsed">
              <span aria-hidden="true">… </span>{item.count} unchanged<span class="sr-only">&nbsp;ingredients</span>
            </li>
          {:else if item.kind === 'add'}
            <li class="ing-row row-add">
              <span class="marker" aria-hidden="true">+</span>
              <span><span class="sr-only">Added:&nbsp;</span>{item.text}</span>
            </li>
          {:else if item.kind === 'del'}
            <li class="ing-row row-del">
              <span class="marker" aria-hidden="true">−</span>
              <span><span class="sr-only">Removed:&nbsp;</span>{item.text}</span>
            </li>
          {:else}
            <li class="ing-row row-same">{item.text}</li>
          {/if}
        {/each}
      </ul>
    {/if}

    {#if step.procedureDiff}
      <p class="proc-diff">
        {#each step.procedureDiff as seg, i (i)}
          {#if seg.kind === 'add'}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{seg.text}<span class="sr-only">]&nbsp;</span></ins>{:else if seg.kind === 'del'}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{seg.text}<span class="sr-only">]&nbsp;</span></del>{:else}{seg.text}{/if}
        {/each}
      </p>
    {/if}
  {/if}
</article>

<style>
  .step-diff {
    display: grid;
    gap: 0.45rem;
    padding: 0.65rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
  }

  .step-diff-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
  }

  .step-diff-title {
    margin: 0;
    font-family: var(--font-body);
    font-weight: var(--font-body-bold-weight);
    font-size: 0.92rem;
    color: var(--ink);
  }

  .step-diff-tags {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .diff-pill {
    padding: 0.1rem 0.42rem;
    border-radius: var(--radius-md);
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    border: 1px solid var(--border);
  }

  .pill-add {
    background: #d9e8c8;
    color: #243912;
    border-color: #3f5d22;
  }

  .pill-del {
    background: var(--danger-soft);
    color: var(--danger);
    border-color: var(--danger);
  }

  .pill-move {
    background: var(--surface);
    color: var(--ink-muted);
  }

  .field-changes {
    display: grid;
    gap: 0.25rem;
    margin: 0;
    font-size: 0.85rem;
  }

  .fc-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 0.6rem;
    align-items: baseline;
  }

  .fc-row dt {
    font-size: 0.75rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-muted);
  }

  .fc-row dd {
    margin: 0;
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .ing-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.2rem;
    font-size: 0.87rem;
  }

  .ing-row {
    position: relative;
    display: flex;
    gap: 0.35rem;
    padding: 0.15rem 0.45rem;
    border-radius: var(--radius-md);
    line-height: 1.4;
  }

  .marker {
    font-weight: var(--font-body-bold-weight);
    flex-shrink: 0;
  }

  .row-add,
  .block-add {
    background: #e4eed9;
    color: #243912;
    border-inline-start: 2.5px solid #3f5d22;
  }

  .row-del,
  .block-del {
    background: var(--danger-soft);
    color: var(--danger);
    border-inline-start: 2.5px solid var(--danger);
    text-decoration: line-through;
    text-decoration-thickness: 1.5px;
  }

  .row-same {
    color: var(--ink-muted);
    padding-inline-start: 0.95rem;
  }

  .row-collapsed {
    color: var(--ink-faint);
    font-size: 0.78rem;
    padding-inline-start: 0.95rem;
    font-style: italic;
  }

  .proc-block,
  .proc-diff {
    position: relative;
    font-size: 0.88rem;
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .proc-block {
    padding: 0.35rem 0.55rem;
    border-radius: var(--radius-md);
  }

  .inline-ins {
    background: #d9e8c8;
    color: #243912;
    font-weight: var(--font-body-bold-weight);
    border-block-end: 1.5px solid #3f5d22;
    text-decoration: none;
    padding-inline: 0.1rem;
  }

  .inline-del {
    background: var(--danger-soft);
    color: var(--danger);
    text-decoration: line-through;
    text-decoration-thickness: 1.5px;
    text-decoration-color: color-mix(in srgb, var(--danger) 75%, transparent);
    padding-inline: 0.1rem;
  }
</style>
