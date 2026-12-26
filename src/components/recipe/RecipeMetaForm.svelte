<script lang="ts">
  /**
   * 1970s Band & Spine recipe index card for core metadata, difficulty radios, and photo panel.
   */
  import type { Difficulty } from '$lib/types';
  import RecipePhotoPanel from './RecipePhotoPanel.svelte';

  interface Props {
    name: string;
    source: string;
    yieldInput: string;
    difficulty: Difficulty;
    equipmentInput: string;
    previewUrl?: string;
    photoIndex?: number;
    photoTotal?: number;
    onPrevPhoto?: () => void;
    onNextPhoto?: () => void;
    onName: (v: string) => void;
    onSource: (v: string) => void;
    onYield: (v: string) => void;
    onDifficulty: (v: Difficulty) => void;
    onEquipment: (v: string) => void;
    onPhotoFile: (file: File) => void;
    onRemovePhoto: () => void;
  }

  const {
    name,
    source,
    yieldInput,
    difficulty,
    equipmentInput,
    previewUrl,
    photoIndex,
    photoTotal,
    onPrevPhoto,
    onNextPhoto,
    onName,
    onSource,
    onYield,
    onDifficulty,
    onEquipment,
    onPhotoFile,
    onRemovePhoto,
  }: Props = $props();

  const uid = $props.id();
  const DIFFICULTIES: ReadonlyArray<{ value: Difficulty; label: string }> = [
    { value: 'easy', label: 'Easy' },
    { value: 'medium', label: 'Medium' },
    { value: 'hard', label: 'Hard' },
  ];
</script>

<section class="index-meta-card" aria-label="Recipe details">
  <div class="tri-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>

  <div class="meta-layout">
    <div class="meta-fields">
      <div class="meta-name-row">
        <label class="ledger-label" for={`ed-name-${uid}`}>Recipe Name</label>
        <input
          id={`ed-name-${uid}`}
          name="name"
          type="text"
          class="index-name-input"
          required
          placeholder="Untitled Recipe"
          value={name}
          oninput={(e) => onName((e.currentTarget as HTMLInputElement).value)}
        />
      </div>

      <div class="ledger-grid">
        <div class="ledger-cell">
          <label class="ledger-label" for={`ed-source-${uid}`}>Source</label>
          <input
            id={`ed-source-${uid}`}
            name="source"
            type="text"
            class="ledger-input"
            placeholder="Book or URL"
            value={source}
            oninput={(e) => onSource((e.currentTarget as HTMLInputElement).value)}
          />
        </div>

        <div class="ledger-cell">
          <label class="ledger-label" for={`ed-yield-${uid}`}>Yield</label>
          <input
            id={`ed-yield-${uid}`}
            name="yield"
            type="text"
            class="ledger-input"
            placeholder="4 servings"
            value={yieldInput}
            oninput={(e) => onYield((e.currentTarget as HTMLInputElement).value)}
          />
        </div>

        <div class="ledger-cell">
          <span id={`ed-diff-${uid}`} class="ledger-label">Difficulty</span>
          <div
            class="diff-seg"
            role="radiogroup"
            aria-labelledby={`ed-diff-${uid}`}
          >
            {#each DIFFICULTIES as opt (opt.value)}
              <label class="diff-opt">
                <input
                  type="radio"
                  name={`difficulty-${uid}`}
                  value={opt.value}
                  class="sr-only"
                  checked={difficulty === opt.value}
                  onchange={() => onDifficulty(opt.value)}
                />
                <span>{opt.label}</span>
              </label>
            {/each}
          </div>
        </div>

        <div class="ledger-cell">
          <label class="ledger-label" for={`ed-equip-${uid}`}>Equipment</label>
          <input
            id={`ed-equip-${uid}`}
            name="equipment"
            type="text"
            class="ledger-input"
            placeholder="Skillet, saucepan"
            value={equipmentInput}
            oninput={(e) =>
              onEquipment((e.currentTarget as HTMLInputElement).value)}
          />
        </div>
      </div>
    </div>

    <RecipePhotoPanel
      {name}
      {previewUrl}
      {photoIndex}
      {photoTotal}
      {onPrevPhoto}
      {onNextPhoto}
      {onPhotoFile}
      {onRemovePhoto}
    />
  </div>
</section>

<style>
  .index-meta-card {
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }

  .tri-stripe {
    display: grid;
    grid-template-columns: 30% 42% 28%;
    block-size: 8px;
  }

  .tri-stripe .s1 {
    background: var(--spine-roast);
  }

  .tri-stripe .s2 {
    background: var(--spine-orange);
  }

  .tri-stripe .s3 {
    background: var(--spine-gold);
  }

  .meta-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  @media (min-width: 780px) {
    .meta-layout {
      grid-template-columns: minmax(0, 1fr) clamp(13rem, 27%, 18rem);
    }
  }

  .meta-fields {
    display: grid;
    grid-template-rows: auto 1fr;
    min-inline-size: 0;
  }

  .meta-name-row {
    padding: 0.95rem var(--space-4) 1rem;
    display: grid;
    gap: 0.35rem;
  }

  .ledger-label {
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--ink-muted);
  }

  .index-name-input {
    inline-size: 100%;
    min-inline-size: 0;
    block-size: 2.9rem;
    padding: 0 0.75rem;
    border: 1.5px solid var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.18rem, 2.3vw, 1.55rem);
    line-height: 1.25;
  }

  .index-name-input::placeholder {
    color: var(--ink-faint);
  }

  .index-name-input:focus-visible {
    border-color: var(--border-strong);
  }

  .ledger-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1px;
    background: var(--border);
    border-block-start: 1px solid var(--border);
  }

  @media (min-width: 600px) {
    .ledger-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .ledger-cell {
    display: grid;
    align-content: start;
    gap: 0.35rem;
    padding: 0.8rem var(--space-4);
    background: var(--surface);
    min-inline-size: 0;
  }

  .ledger-input {
    inline-size: 100%;
    min-inline-size: 0;
    block-size: var(--ctrl-h, 2.5rem);
    padding: 0 0.65rem;
    border: 1.5px solid var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    font-size: max(1rem, 1em);
  }

  .ledger-input::placeholder {
    color: var(--ink-faint);
  }

  .ledger-input:focus-visible {
    border-color: var(--border-strong);
  }

  .diff-seg {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    block-size: var(--ctrl-h, 2.5rem);
  }

  .diff-opt {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    block-size: 100%;
    padding: 0 0.5rem;
    border: 1.5px solid var(--ink-faint);
    border-radius: 0;
    background: var(--surface);
    font-size: max(1rem, 1em);
    font-weight: var(--font-body-weight);
    color: var(--ink);
    cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .diff-opt + .diff-opt {
    margin-inline-start: -1.5px;
  }

  .diff-opt:first-child {
    border-start-start-radius: var(--radius-md);
    border-end-start-radius: var(--radius-md);
  }

  .diff-opt:last-child {
    border-start-end-radius: var(--radius-md);
    border-end-end-radius: var(--radius-md);
  }

  .diff-opt:hover:not(:has(input:checked)) {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .diff-opt:has(input:checked) {
    z-index: 1;
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-ink);
    font-weight: var(--font-body-bold-weight);
  }

  .diff-opt:has(input:focus-visible) {
    z-index: 2;
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }
</style>
