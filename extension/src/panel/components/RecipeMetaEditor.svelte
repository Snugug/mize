<script lang="ts">
  import type { Difficulty } from '$lib/types';

  interface Props {
    name: string;
    yieldInput: string;
    difficulty: Difficulty;
    equipmentInput: string;
    source: string;
    onName: (v: string) => void;
    onYield: (v: string) => void;
    onDifficulty: (v: Difficulty) => void;
    onEquipment: (v: string) => void;
    onSource: (v: string) => void;
  }

  const {
    name,
    yieldInput,
    difficulty,
    equipmentInput,
    source,
    onName,
    onYield,
    onDifficulty,
    onEquipment,
    onSource,
  }: Props = $props();

  const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];
</script>

<section class="meta-card" aria-label="Recipe details">
  <div class="meta-field">
    <label class="meta-label" for="ext-recipe-name">Title</label>
    <input
      id="ext-recipe-name"
      type="text"
      class="field title-field"
      placeholder="Recipe title"
      value={name}
      oninput={(e) => onName((e.currentTarget as HTMLInputElement).value)}
    />
  </div>

  <div class="meta-row">
    <div class="meta-field">
      <label class="meta-label" for="ext-recipe-yield">Yield</label>
      <input
        id="ext-recipe-yield"
        type="text"
        class="field"
        placeholder="4 servings"
        value={yieldInput}
        oninput={(e) => onYield((e.currentTarget as HTMLInputElement).value)}
      />
    </div>

    <fieldset class="diff-group">
      <legend class="meta-label">Difficulty</legend>
      <div class="diff-seg">
        {#each DIFFICULTIES as level (level)}
          <button
            type="button"
            class={['diff-btn', difficulty === level && 'is-active']}
            aria-pressed={difficulty === level}
            onclick={() => onDifficulty(level)}
          >
            {level[0].toUpperCase() + level.slice(1)}
          </button>
        {/each}
      </div>
    </fieldset>
  </div>

  <div class="meta-field">
    <label class="meta-label" for="ext-recipe-equipment">Equipment</label>
    <input
      id="ext-recipe-equipment"
      type="text"
      class="field"
      placeholder="Skillet, Dutch oven"
      value={equipmentInput}
      oninput={(e) => onEquipment((e.currentTarget as HTMLInputElement).value)}
    />
  </div>

  <div class="meta-field">
    <label class="meta-label" for="ext-recipe-source">Source</label>
    <input
      id="ext-recipe-source"
      type="text"
      class="field"
      placeholder="https://..."
      value={source}
      oninput={(e) => onSource((e.currentTarget as HTMLInputElement).value)}
    />
  </div>
</section>

<style>
  .meta-card {
    display: grid;
    gap: 0.65rem;
    padding: 0.75rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .meta-field {
    display: grid;
    gap: 0.25rem;
    min-inline-size: 0;
  }

  .meta-label {
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--ink-muted);
  }

  .title-field {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-size: 1.05rem;
  }

  .meta-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.65rem;
  }

  .diff-group {
    border: 0;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.25rem;
  }

  .diff-seg {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .diff-btn {
    min-block-size: 2.5rem;
    padding: 0.3rem 0.4rem;
    border: 1.5px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.82rem;
    font-weight: var(--font-body-bold-weight);
    transition: background-color 120ms ease, color 120ms ease;
  }

  .diff-btn + .diff-btn {
    margin-inline-start: -1.5px;
  }

  .diff-btn:first-child {
    border-start-start-radius: var(--radius-md);
    border-end-start-radius: var(--radius-md);
  }

  .diff-btn:last-child {
    border-start-end-radius: var(--radius-md);
    border-end-end-radius: var(--radius-md);
  }

  .diff-btn:hover:not(.is-active) {
    background: var(--surface-bright);
    color: var(--accent);
  }

  .diff-btn.is-active {
    position: relative;
    z-index: 1;
    background: var(--spine-bg);
    color: var(--spine-gold-bright);
    border-color: var(--spine-bg);
  }
</style>
