<script lang="ts">
  /**
   * Dedicated Text import pane: recipe textarea beside an optional Dish photo slot.
   */
  import { onMount } from 'svelte';
  import type { PhotoPreview } from '$lib/import/input';
  import ImportDishSlot from './ImportDishSlot.svelte';

  interface Props {
    value: string;
    dishPhoto: PhotoPreview | null;
    busy: boolean;
    onChange: (value: string) => void;
    onSetDishPhoto: (file: File) => void;
    onClearDishPhoto: () => void;
  }

  const {
    value,
    dishPhoto,
    busy,
    onChange,
    onSetDishPhoto,
    onClearDishPhoto,
  }: Props = $props();

  let textareaEl = $state<HTMLTextAreaElement>();

  onMount(() => {
    textareaEl?.focus();
  });
</script>

<div class="text-split">
  <div class="text-col">
    <label for="import-recipe-text" class="col-label">Recipe text</label>
    <textarea
      bind:this={textareaEl}
      id="import-recipe-text"
      name="recipeText"
      class="field recipe-area"
      placeholder="Paste recipe…"
      disabled={busy}
      {value}
      oninput={(e) => onChange(e.currentTarget.value)}
    ></textarea>
  </div>

  <ImportDishSlot
    photo={dishPhoto}
    {busy}
    onSelect={onSetDishPhoto}
    onClear={onClearDishPhoto}
  />
</div>

<style>
  .text-split {
    flex: 1 1 auto;
    min-block-size: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.45fr) minmax(0, 0.9fr);
    gap: var(--space-3);
  }

  .text-col {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    min-block-size: 0;
  }

  .col-label {
    font-size: 0.86rem;
    font-weight: var(--font-body-bold-weight);
  }

  .recipe-area {
    flex: 1 1 auto;
    min-block-size: 9rem;
    resize: none;
    font-size: max(1rem, 1em);
  }

  @media (max-width: 600px) {
    .text-split {
      flex: 0 0 auto;
      grid-template-columns: 1fr;
    }

    .recipe-area {
      min-block-size: 8rem;
    }
  }
</style>
