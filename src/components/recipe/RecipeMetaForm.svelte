<script lang="ts">
  import type { Difficulty } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    name: string;
    source: string;
    yieldInput: string;
    difficulty: Difficulty;
    equipmentInput: string;
    previewUrl?: string;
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
    onName,
    onSource,
    onYield,
    onDifficulty,
    onEquipment,
    onPhotoFile,
    onRemovePhoto,
  }: Props = $props();
</script>

<section class="meta-card">
  <div class="meta-grid">
    <label class="form-row span-2">
      <span class="label">Recipe Name</span>
      <input
        type="text"
        class="field"
        required
        placeholder="Brown Butter, Sage, and Wild Mushroom Dressing"
        value={name}
        oninput={(e) => onName((e.currentTarget as HTMLInputElement).value)}
      />
    </label>

    <label class="form-row">
      <span class="label">Source</span>
      <input
        type="text"
        class="field"
        placeholder="URL or cookbook"
        value={source}
        oninput={(e) => onSource((e.currentTarget as HTMLInputElement).value)}
      />
    </label>

    <label class="form-row">
      <span class="label">Yield</span>
      <input
        type="text"
        class="field"
        placeholder="6–8 portions"
        value={yieldInput}
        oninput={(e) => onYield((e.currentTarget as HTMLInputElement).value)}
      />
    </label>

    <label class="form-row">
      <span class="label">Difficulty</span>
      <select
        class="field"
        value={difficulty}
        onchange={(e) =>
          onDifficulty((e.currentTarget as HTMLSelectElement).value as Difficulty)}
      >
        <option value="easy">Easy</option>
        <option value="medium">Medium</option>
        <option value="hard">Hard</option>
      </select>
    </label>

    <label class="form-row">
      <span class="label">Equipment</span>
      <input
        type="text"
        class="field"
        placeholder="Saucepan, large skillet, 13x9 baking dish"
        value={equipmentInput}
        oninput={(e) => onEquipment((e.currentTarget as HTMLInputElement).value)}
      />
    </label>
  </div>

  <div class="photo-row">
    {#if previewUrl}
      <img src={previewUrl} alt={name || 'Recipe'} class="thumb" />
    {/if}
    <label class="btn btn-sm">
      <Icon name="camera" size={15} />
      <span>{previewUrl ? 'Change Photo' : 'Add Photo'}</span>
      <input
        type="file"
        accept="image/*"
        class="sr-only"
        onchange={(e) => {
          const f = (e.currentTarget as HTMLInputElement).files?.[0];
          if (f) onPhotoFile(f);
        }}
      />
    </label>
    {#if previewUrl}
      <button type="button" class="btn btn-ghost btn-sm" onclick={onRemovePhoto}>
        Remove
      </button>
    {/if}
  </div>
</section>

<style>
  .meta-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--surface);
    padding: var(--space-4);
    display: grid;
    gap: var(--space-3);
  }

  .meta-grid {
    display: grid;
    gap: var(--space-3);
  }

  @media (min-width: 640px) {
    .meta-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .span-2 {
      grid-column: 1 / -1;
    }
  }

  .form-row {
    display: grid;
    gap: 0.3rem;
  }

  .label {
    font-size: 0.8rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-muted);
  }

  .photo-row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding-block-start: 0.25rem;
  }

  .thumb {
    inline-size: 4.5rem;
    block-size: 3.25rem;
    border-radius: var(--radius-sm);
    object-fit: cover;
    border: 1px solid var(--border);
  }
</style>
