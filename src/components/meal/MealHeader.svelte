<script lang="ts">
  /**
   * Editable meal title + optional serve date & time header bar.
   */
  import MealDateTimeBar from './MealDateTimeBar.svelte';

  interface Props {
    name: string;
    serveDate?: string;
    serveTime?: string;
    onRename: (nextName: string) => void;
    onDateTimeChange: (patch: { serveDate?: string; serveTime?: string }) => void;
  }

  const { name, serveDate, serveTime, onRename, onDateTimeChange }: Props = $props();

  let draftName = $state('');

  $effect(() => {
    draftName = name;
  });

  function commitRename(): void {
    const trimmed = draftName.trim();
    if (!trimmed) {
      draftName = name;
      return;
    }
    if (trimmed !== name) {
      onRename(trimmed);
    }
  }

  function handleNameKeydown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.currentTarget as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      draftName = name;
      (e.currentTarget as HTMLInputElement).blur();
    }
  }
</script>

<header class="meal-head">
  <label class="sr-only" for="meal-name-input">Meal name</label>
  <input
    id="meal-name-input"
    name="mealName"
    type="text"
    class="meal-name-edit"
    aria-label="Meal name"
    enterkeyhint="done"
    bind:value={draftName}
    onblur={commitRename}
    onkeydown={handleNameKeydown}
  />
  <MealDateTimeBar {serveDate} {serveTime} onChange={onDateTimeChange} />
</header>

<style>
  .meal-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 1rem;
    padding-block-end: 0.65rem;
    border-block-end: 2px solid var(--border-strong);
  }

  .meal-name-edit {
    flex: 1 1 14rem;
    min-inline-size: 0;
    min-block-size: 2.75rem;
    padding: 0.2rem 0.35rem;
    margin-inline-start: -0.35rem;
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-variant-ligatures: common-ligatures discretionary-ligatures contextual;
    font-variant-numeric: diagonal-fractions ordinal;
    font-feature-settings: var(--font-title-features);
    font-size: clamp(1.6rem, 3vw, 2.25rem);
    line-height: 1.18;
    color: var(--ink);
    transition: border-color 120ms ease, background-color 120ms ease;
  }

  .meal-name-edit:focus {
    background: var(--surface);
    border-color: var(--border-strong);
  }
</style>
