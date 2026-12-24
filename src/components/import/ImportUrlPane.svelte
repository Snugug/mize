<script lang="ts">
  /**
   * Dedicated Link (URL) import pane.
   */
  import { onMount } from 'svelte';

  interface Props {
    value: string;
    busy: boolean;
    onChange: (value: string) => void;
  }

  const { value, busy, onChange }: Props = $props();

  let inputEl = $state<HTMLInputElement>();

  onMount(() => {
    inputEl?.focus();
  });
</script>

<div class="url-pane">
  <label for="import-url" class="field-label">Recipe URL</label>
  <input
    bind:this={inputEl}
    id="import-url"
    name="recipeUrl"
    type="url"
    class="field url-input"
    placeholder="https://…"
    autocomplete="off"
    autocorrect="off"
    autocapitalize="none"
    spellcheck="false"
    enterkeyhint="go"
    disabled={busy}
    {value}
    oninput={(e) => onChange(e.currentTarget.value)}
  />
</div>

<style>
  .url-pane {
    display: grid;
    gap: 0.4rem;
    align-content: start;
  }

  .field-label {
    font-size: 0.88rem;
    font-weight: var(--font-body-bold-weight);
  }

  .url-input {
    font-size: max(1rem, 1em);
  }
</style>
