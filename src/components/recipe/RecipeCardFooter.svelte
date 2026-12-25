<script lang="ts">
  import type { Difficulty } from '$lib/types';

  interface Props {
    difficulty: Difficulty;
    yieldText: string;
    totalTime?: string;
    timeRows: ReadonlyArray<readonly [string, string]>;
  }

  const { difficulty, yieldText, totalTime, timeRows }: Props = $props();
</script>

<div class="card-ledger">
  <div class="card-ledger-inner">
    <div class="ledger-cell">
      <span class="ledger-k">Difficulty</span>
      <span class="ledger-v diff">{difficulty}</span>
    </div>
    <div class="ledger-cell">
      <span class="ledger-k">Yield</span>
      <span class="ledger-v tabular fractions">{yieldText}</span>
    </div>
    {#if totalTime}
      <div class="ledger-cell">
        <span class="ledger-k">Total Time</span>
        <span class="ledger-v tabular">{totalTime}</span>
      </div>
    {/if}
  </div>
</div>

{#if timeRows.length > 0}
  <div class="card-spec">
    <dl class="card-spec-inner" aria-label="Cooking times">
      {#each timeRows as [label, val] (label)}
        <div class="spec-row">
          <dt>{label}</dt>
          <dd class="tabular">{val}</dd>
        </div>
      {/each}
    </dl>
  </div>
{:else}
  <div class="card-spec card-spec-empty" aria-hidden="true"></div>
{/if}

<style>
  .card-ledger,
  .card-spec {
    container: recipe-card / inline-size;
    min-inline-size: 0;
  }

  .card-ledger {
    grid-row: 3;
    border-block-start: 1px solid var(--border);
    background: var(--border);
    display: grid;
  }

  .card-ledger-inner {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(5.25rem, 1fr));
    gap: 1px;
    background: var(--border);
    block-size: 100%;
  }

  .ledger-cell {
    display: grid;
    align-content: start;
    gap: 0.1rem;
    padding: 0.5rem 0.85rem;
    background: var(--surface);
    min-inline-size: 0;
  }

  .ledger-k {
    font-size: 0.62rem;
    font-weight: var(--font-body-bold-weight);
    letter-spacing: 0.08em;
    line-height: 1.15;
    text-transform: uppercase;
    color: var(--ink-faint);
  }

  .ledger-v {
    font-size: 0.86rem;
    color: var(--ink);
    line-height: 1.3;
  }

  .diff {
    text-transform: capitalize;
    font-weight: var(--font-body-bold-weight);
  }

  /* Polaroid-style dark espresso timing specification strip */
  .card-spec {
    grid-row: 4;
    background: var(--spine-bg);
    color: var(--spine-ink);
    border-block-start: 1.5px solid var(--border-strong);
    display: grid;
    align-content: center;
  }

  .card-spec-inner {
    margin: 0;
    padding: 0.65rem 1rem;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(5rem, 1fr));
    gap: 0.35rem 0.85rem;
    align-content: center;
  }

  .card-spec-empty {
    border-block-start: 0;
  }

  .spec-row {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.08rem;
    font-size: 0.76rem;
    min-inline-size: 0;
  }

  .spec-row dt {
    font-size: 0.62rem;
    font-weight: var(--font-body-bold-weight);
    letter-spacing: 0.08em;
    line-height: 1.15;
    text-transform: uppercase;
    color: var(--spine-muted);
  }

  .spec-row dd {
    margin: 0;
    font-weight: var(--font-body-bold-weight);
    color: var(--spine-gold-bright);
    line-height: 1.18;
  }

  @container recipe-card (inline-size < 18rem) {
    .ledger-cell {
      padding: 0.45rem 0.65rem;
    }

    .card-spec-inner {
      padding: 0.55rem 0.75rem;
    }
  }

  @container recipe-card (inline-size >= 23rem) {
    .ledger-cell {
      padding: 0.55rem 1.05rem;
    }

    .card-spec-inner {
      padding: 0.7rem 1.2rem;
      gap: 0.4rem 1rem;
    }
  }

  @container recipe-list (inline-size >= 500px) {
    .card-ledger {
      grid-column: 2;
      grid-row: 2;
    }

    .card-ledger-inner {
      grid-template-columns: repeat(auto-fit, minmax(4.5rem, 1fr));
    }

    .ledger-cell {
      padding: 0.45rem 0.7rem;
    }

    .ledger-cell:first-child {
      padding-inline-start: 1rem;
    }

    .card-spec {
      grid-column: 3;
      grid-row: 1 / span 2;
      border-block-start: 0;
      align-content: stretch;
    }

    .card-spec-empty {
      display: none;
    }

    .card-spec-inner {
      padding: 0.45rem 0.75rem;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: repeat(3, minmax(0, 1fr));
      gap: 0;
      align-content: stretch;
      block-size: 100%;
    }

    .spec-row {
      padding-block: 0.2rem;
      border-block-end: 1px solid var(--spine-border);
    }

    .spec-row:last-child {
      border-block-end: 0;
    }
  }

  @container recipe-card (inline-size >= 28rem) {
    .ledger-cell {
      padding: 0.55rem 1.25rem;
    }

    .ledger-cell:first-child {
      padding-inline-start: 1.5rem;
    }
  }
</style>
