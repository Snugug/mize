<script lang="ts">
  /**
   * Ephemeral multi-line ingredient entry dialog for Global Groceries.
   * Starts empty each time it opens and resets after submitting so users can
   * quickly append one or more items without editing a persistent list.
   */
  import Dialog from '$components/ui/Dialog.svelte';

  interface Props {
    open: boolean;
    onClose: () => void;
    onAdd: (text: string) => void;
  }

  const { open, onClose, onAdd }: Props = $props();

  let draft = $state('');

  $effect(() => {
    if (open) {
      draft = '';
    }
  });

  function handleSubmit(e: SubmitEvent): void {
    e.preventDefault();
    if (!draft.trim()) return;
    const text = draft;
    draft = '';
    onAdd(text);
    onClose();
  }
</script>

<Dialog {open} title="Add Ingredients" {onClose}>
  {#snippet body()}
    <form class="extra-form" onsubmit={handleSubmit}>
      <label class="sr-only" for="extra-grocery-ingredients">Ingredients</label>
      <textarea
        id="extra-grocery-ingredients"
        name="extraIngredients"
        class="extra-area"
        rows="6"
        placeholder="One ingredient per line"
        bind:value={draft}
      ></textarea>

      <div class="extra-actions">
        <button type="button" class="btn" onclick={onClose}>Cancel</button>
        <button
          type="submit"
          class="btn btn-primary"
          disabled={!draft.trim()}
        >
          Add
        </button>
      </div>
    </form>
  {/snippet}
</Dialog>

<style>
  .extra-form {
    display: grid;
    gap: var(--space-3);
  }

  .extra-area {
    inline-size: 100%;
    min-inline-size: 0;
    block-size: auto;
    field-sizing: content;
    min-block-size: 7lh;
    max-block-size: 18lh;
    padding: 0.6rem 0.75rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    font-size: max(1rem, 1em);
    line-height: 1.5;
    resize: vertical;
  }

  .extra-area::placeholder {
    color: var(--ink-faint);
    opacity: 0.72;
  }

  .extra-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
