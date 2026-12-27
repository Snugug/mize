<script lang="ts">
  /**
   * Semantic diff <tbody> matching Mize's 2-column CookTable layout
   * (Krete serif step header row + 1970s time badges + Ingredients | Procedure cells).
   */
  import { formatTimeSpan, splitProcedureLines } from '$lib/nlp';
  import type { StepDiff } from '$lib/recipe/history-diff';

  interface Props {
    step: StepDiff;
  }

  const { step }: Props = $props();

  const addedProcLines = $derived(
    step.kind === 'added' && step.addedSnapshot
      ? splitProcedureLines(step.addedSnapshot.procedure)
      : [],
  );
  const removedProcLines = $derived(
    step.kind === 'removed' && step.removedSnapshot
      ? splitProcedureLines(step.removedSnapshot.procedure)
      : [],
  );
  const unchangedProcLines = $derived(
    step.unchangedProcedure ? splitProcedureLines(step.unchangedProcedure) : [],
  );
  const hasMoved = $derived(
    step.stepNumberBefore !== undefined && step.stepNumberAfter !== undefined,
  );
  const snapshotGroup = $derived(step.addedSnapshot ?? step.removedSnapshot);
  const hasMetaRow = $derived(
    Boolean(
      step.optionalChange ||
        step.makeAheadChange ||
        step.timesChange ||
        step.subRecipeChange ||
        ((step.kind === 'added' || step.kind === 'removed') &&
          (step.snapshotMeta?.optional ||
            step.snapshotMeta?.makeAhead ||
            step.snapshotMeta?.subRecipe)),
    ),
  );
  const showBodyCells = $derived(step.kind !== 'reordered');
</script>

<tbody class={['diff-tbody', `kind-${step.kind}`]}>
  <tr class="step-head-row">
    <th scope="colgroup" colspan="2">
      <div class="step-head-inner">
        <div class="step-head-left">
          {#if step.titleChange}
            <span class="step-label">
              {#if step.titleChange.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{step.titleChange.before}<span class="sr-only">]&nbsp;</span></del>{/if}
              {#if step.titleChange.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{step.titleChange.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
            </span>
          {:else}
            <span class="step-label">{step.title}</span>
          {/if}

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
        </div>

        {#if snapshotGroup && (snapshotGroup.times.active || snapshotGroup.times.inactive || snapshotGroup.times.rest)}
          <div class="step-times">
            {#if snapshotGroup.times.active}
              <span class="time-item time-active tabular">
                <strong>Active</strong> {formatTimeSpan(snapshotGroup.times.active)}
              </span>
            {/if}
            {#if snapshotGroup.times.inactive}
              <span class="time-item time-inactive tabular">
                <strong>Inactive</strong> {formatTimeSpan(snapshotGroup.times.inactive)}
              </span>
            {/if}
            {#if snapshotGroup.times.rest}
              <span class="time-item time-rest tabular">
                <strong>Rest</strong> {formatTimeSpan(snapshotGroup.times.rest)}
              </span>
            {/if}
          </div>
        {/if}
      </div>
    </th>
  </tr>

  {#if hasMetaRow}
    <tr class="step-meta-row">
      <td colspan="2">
        <dl class="field-changes">
          {#if step.subRecipeChange}
            <div class="fc-row">
              <dt>Sub-recipe</dt>
              <dd>
                {#if step.subRecipeChange.before}<del class="inline-del"><span class="sr-only">&nbsp;[removed:&nbsp;</span>{step.subRecipeChange.before}<span class="sr-only">]&nbsp;</span></del>{/if}
                {#if step.subRecipeChange.after}<ins class="inline-ins"><span class="sr-only">&nbsp;[added:&nbsp;</span>{step.subRecipeChange.after}<span class="sr-only">]&nbsp;</span></ins>{/if}
              </dd>
            </div>
          {:else if step.snapshotMeta?.subRecipe}
            <div class="fc-row"><dt>Sub-recipe</dt><dd>{step.snapshotMeta.subRecipe}</dd></div>
          {/if}
          {#if step.optionalChange}
            <div class="fc-row">
              <dt>Optional</dt>
              <dd>{step.optionalChange.after ? 'Optional' : 'Required'}</dd>
            </div>
          {:else if step.snapshotMeta?.optional}
            <div class="fc-row"><dt>Optional</dt><dd>Optional</dd></div>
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
          {:else if step.snapshotMeta?.makeAhead}
            <div class="fc-row"><dt>Make ahead</dt><dd>{step.snapshotMeta.makeAhead}</dd></div>
          {/if}
        </dl>
      </td>
    </tr>
  {/if}

  {#if showBodyCells}
    <tr class="step-body-row">
      <td class="cell-ing" data-label="Ingredients">
        {#if step.kind === 'added' && step.addedSnapshot}
          {#if step.addedSnapshot.ingredients.length > 0}
            <ul class="ing-list">
              {#each step.addedSnapshot.ingredients as ing, i (i)}
                <li class="diff-row row-add">
                  <span class="marker" aria-hidden="true">+</span>
                  <span class="diff-text"><span class="sr-only">Added:&nbsp;</span>{ing.raw}</span>
                </li>
              {/each}
            </ul>
          {:else}
            <span class="no-ing">—</span>
          {/if}
        {:else if step.kind === 'removed' && step.removedSnapshot}
          {#if step.removedSnapshot.ingredients.length > 0}
            <ul class="ing-list">
              {#each step.removedSnapshot.ingredients as ing, i (i)}
                <li class="diff-row row-del is-full-del">
                  <span class="marker" aria-hidden="true">−</span>
                  <span class="diff-text"><span class="sr-only">Removed:&nbsp;</span>{ing.raw}</span>
                </li>
              {/each}
            </ul>
          {:else}
            <span class="no-ing">—</span>
          {/if}
        {:else if step.ingredientDiffs.length > 0}
          <ul class="ing-list">
            {#each step.ingredientDiffs as item, i (i)}
              {#if item.kind === 'add'}
                <li class="diff-row row-add">
                  <span class="marker" aria-hidden="true">+</span>
                  <span class="diff-text"><span class="sr-only">Added:&nbsp;</span>{item.text}</span>
                </li>
              {:else if item.kind === 'del'}
                <li class="diff-row row-del is-full-del">
                  <span class="marker" aria-hidden="true">−</span>
                  <span class="diff-text"><span class="sr-only">Removed:&nbsp;</span>{item.text}</span>
                </li>
              {:else}
                <li class="diff-row row-same"><span class="diff-text">{item.text}</span></li>
              {/if}
            {/each}
          </ul>
        {:else}
          <span class="no-ing">—</span>
        {/if}
      </td>

      <td class="cell-proc" data-label="Procedure">
        {#if step.kind === 'added'}
          {#if addedProcLines.length > 0}
            <ul class="proc-list">
              {#each addedProcLines as line, i (i)}
                <li class="diff-row row-add">
                  <span class="marker" aria-hidden="true">+</span>
                  <span class="diff-text"><span class="sr-only">Added procedure:&nbsp;</span>{line}</span>
                </li>
              {/each}
            </ul>
          {:else}
            <span class="no-ing">—</span>
          {/if}
        {:else if step.kind === 'removed'}
          {#if removedProcLines.length > 0}
            <ul class="proc-list">
              {#each removedProcLines as line, i (i)}
                <li class="diff-row row-del is-full-del">
                  <span class="marker" aria-hidden="true">−</span>
                  <span class="diff-text"><span class="sr-only">Removed procedure:&nbsp;</span>{line}</span>
                </li>
              {/each}
            </ul>
          {:else}
            <span class="no-ing">—</span>
          {/if}
        {:else if step.procedureLineDiffs && step.procedureLineDiffs.length > 0}
          <ul class="proc-list">
            {#each step.procedureLineDiffs as line, i (i)}
              {#if line.kind === 'add'}
                <li class="diff-row row-add">
                  <span class="marker" aria-hidden="true">+</span>
                  <span class="diff-text">
                    <span class="sr-only">Added:&nbsp;</span>
                    {#if line.segments}
                      {#each line.segments as seg, si (si)}
                        {#if seg.kind === 'add'}<ins class="word-add">{seg.text}</ins>{:else}{seg.text}{/if}
                      {/each}
                    {:else}
                      {line.text}
                    {/if}
                  </span>
                </li>
              {:else if line.kind === 'del'}
                <li class={['diff-row', 'row-del', !line.segments && 'is-full-del']}>
                  <span class="marker" aria-hidden="true">−</span>
                  <span class="diff-text">
                    <span class="sr-only">Removed:&nbsp;</span>
                    {#if line.segments}
                      {#each line.segments as seg, si (si)}
                        {#if seg.kind === 'del'}<del class="word-del">{seg.text}</del>{:else}{seg.text}{/if}
                      {/each}
                    {:else}
                      {line.text}
                    {/if}
                  </span>
                </li>
              {:else}
                <li class="diff-row row-same"><span class="diff-text">{line.text}</span></li>
              {/if}
            {/each}
          </ul>
        {:else if unchangedProcLines.length > 0}
          <ul class="proc-list">
            {#each unchangedProcLines as line, i (i)}
              <li class="diff-row row-same"><span class="diff-text">{line}</span></li>
            {/each}
          </ul>
        {:else}
          <span class="no-ing">—</span>
        {/if}
      </td>
    </tr>
  {/if}
</tbody>
