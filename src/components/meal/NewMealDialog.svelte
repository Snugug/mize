<script lang="ts">
  /**
   * Modal dialog for creating a new meal with a required name and optional serve date & time.
   */
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';

  export interface NewMealPayload {
    name: string;
    serveDate?: string;
    serveTime?: string;
  }

  interface Props {
    open: boolean;
    creating?: boolean;
    onClose: () => void;
    onCreate: (payload: NewMealPayload) => void | Promise<void>;
  }

  const { open, creating = false, onClose, onCreate }: Props = $props();

  let name = $state('');
  let serveDate = $state('');
  let serveTime = $state('');

  $effect(() => {
    if (open) {
      name = '';
      serveDate = '';
      serveTime = '';
    }
  });

  function handleSubmit(e: SubmitEvent): void {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    void onCreate({
      name: trimmed,
      serveDate: serveDate || undefined,
      serveTime: serveTime || undefined,
    });
  }
</script>

<Dialog {open} title="New Meal" {onClose}>
  {#snippet body()}
    <form class="meal-form" onsubmit={handleSubmit}>
      <div class="form-group">
        <label class="field-label" for="new-meal-name">
          Name <span aria-hidden="true">*</span>
        </label>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          id="new-meal-name"
          name="mealName"
          type="text"
          class="field"
          required
          autofocus
          autocomplete="off"
          enterkeyhint="next"
          bind:value={name}
        />
      </div>

      <div class="dt-grid">
        <div class="form-group">
          <label class="field-label" for="new-meal-date">Date</label>
          <div class={['dt-input-wrap', serveDate && 'filled']}>
            <span class="dt-icon" aria-hidden="true">
              <Icon name="calendar" size={16} />
            </span>
            <input
              id="new-meal-date"
              name="serveDate"
              type="date"
              class="dt-input tabular"
              bind:value={serveDate}
            />
          </div>
        </div>

        <div class="form-group">
          <label class="field-label" for="new-meal-time">Time</label>
          <div class={['dt-input-wrap', serveTime && 'filled']}>
            <span class="dt-icon" aria-hidden="true">
              <Icon name="schedule" size={16} />
            </span>
            <input
              id="new-meal-time"
              name="serveTime"
              type="time"
              class="dt-input tabular"
              bind:value={serveTime}
            />
          </div>
        </div>
      </div>

      <div class="form-actions">
        <button type="button" class="btn" onclick={onClose}>Cancel</button>
        <button
          type="submit"
          class="btn btn-primary"
          disabled={!name.trim() || creating}
        >
          Create
        </button>
      </div>
    </form>
  {/snippet}
</Dialog>

<style>
  .meal-form {
    display: grid;
    gap: var(--space-4);
  }

  .form-group {
    display: grid;
    gap: 0.3rem;
    min-inline-size: 0;
  }

  .field-label {
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    color: var(--ink-muted);
  }

  .dt-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(10.5rem, 1fr));
    gap: var(--space-3);
  }

  .dt-input-wrap {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-block-size: 2.75rem;
    padding: 0 0.6rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink-muted);
    transition: border-color 120ms ease, color 120ms ease;
  }

  .dt-input-wrap.filled {
    border-color: var(--border-strong);
    color: var(--ink);
  }

  .dt-input-wrap:hover {
    border-color: var(--accent);
  }

  .dt-input-wrap:focus-within {
    border-color: var(--border-strong);
    outline: var(--focus-ring);
    outline-offset: var(--focus-offset);
  }

  .dt-icon {
    display: inline-flex;
    color: var(--ink-muted);
    flex-shrink: 0;
  }

  .dt-input-wrap.filled .dt-icon {
    color: var(--accent);
  }

  .dt-input {
    flex: 1;
    min-inline-size: 0;
    inline-size: 100%;
    border: 0;
    padding: 0;
    background: transparent;
    color: inherit;
    font-size: max(1rem, 0.9rem);
    font-weight: var(--font-body-bold-weight);
    line-height: 1.2;
  }

  .dt-input:focus-visible {
    outline: none;
    box-shadow: none;
  }

  .form-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    padding-block-start: var(--space-1);
  }
</style>
