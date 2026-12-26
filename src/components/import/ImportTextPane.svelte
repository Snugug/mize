<script lang="ts">
  /**
   * Dedicated Text import pane: full-pane recipe textarea with no visual clutter.
   */
  import { onMount } from 'svelte';

  interface Props {
    value: string;
    busy: boolean;
    onChange: (value: string) => void;
  }

  const { value, busy, onChange }: Props = $props();

  let textareaEl = $state<HTMLTextAreaElement>();

  onMount(() => {
    textareaEl?.focus();
  });
</script>

<div class="text-pane">
  <label for="import-recipe-text" class="sr-only">Recipe text</label>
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

<style>
  .text-pane {
    flex: 1 1 auto;
    min-block-size: 0;
    display: flex;
    flex-direction: column;
  }

  .recipe-area {
    flex: 1 1 auto;
    min-block-size: 0;
    block-size: 100%;
    resize: none;
    font-size: max(1rem, 1em);
  }
</style>
