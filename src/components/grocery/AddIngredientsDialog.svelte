<script lang="ts">
  /**
   * Open multi-line ingredient list dialog for Global Groceries.
   * Lines are parsed identically to recipe ingredients via parseIngredientBlock
   * and aggregated alongside recipe & meal groceries.
   */
  import Dialog from '$components/ui/Dialog.svelte';

  interface Props {
    open: boolean;
    initialText: string;
    onClose: () => void;
    onSave: (text: string) => void;
  }

  const { open, initialText, onClose, onSave }: Props = $props();

  let draft = $state('');

  $effect(() => {
    if (open) {
      draft = initialText;
    }
  });

  function handleSubmit(e: SubmitEvent): void {
    e.preventDefault();
    onSave(draft);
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
        <button type="submit" class="btn btn-primary">Save</button>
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
