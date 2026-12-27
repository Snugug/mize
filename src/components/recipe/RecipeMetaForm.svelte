<script lang="ts">
  /**
   * 1970s Band & Spine recipe index card for core metadata, difficulty radios, and photo panel.
   */
  import type { Difficulty } from '$lib/types';
  import RecipePhotoPanel from './RecipePhotoPanel.svelte';
  import './recipe-meta-form.css';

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
