<script lang="ts">
  /**
   * Compact Google AI Studio Gemini API key onboarding and management pane.
   */
  import { onMount } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import type { KeyStatus } from '$lib/import/key-store';

  const AI_STUDIO_URL = 'https://aistudio.google.com/api-keys';

  interface Props {
    keyStatus: KeyStatus;
    notice?: string;
    saving?: boolean;
    onSave: (apiKey: string, rememberOnDevice: boolean) => Promise<void>;
    onForget: () => Promise<void>;
  }

  const {
    keyStatus,
    notice = '',
    saving = false,
    onSave,
    onForget,
  }: Props = $props();

  let keyInput = $state('');
  let showKey = $state(false);
  let rememberOnDevice = $state(true);
  let error = $state('');
  let inputEl = $state<HTMLInputElement>();

  const hasExistingKey = $derived(keyStatus !== 'none');

  onMount(() => {
    inputEl?.focus();
  });

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (saving) return;
    const trimmed = keyInput.trim();
    if (!trimmed) {
      error = 'Paste your Gemini API key.';
      inputEl?.focus();
      return;
    }
    if (trimmed.length < 16 || /\s/.test(trimmed)) {
      error = 'Invalid Gemini API key.';
      inputEl?.focus();
      return;
    }
    error = '';
    try {
      await onSave(trimmed, rememberOnDevice);
      keyInput = '';
      showKey = false;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not save API key.';
    }
  }

  async function handleForget(): Promise<void> {
    error = '';
    keyInput = '';
    await onForget();
    inputEl?.focus();
  }
</script>

<form id="gemini-key-form" class="key-step" onsubmit={handleSubmit} novalidate>
  <ol class="guide-steps">
    <li>
      <a
        href={AI_STUDIO_URL}
        target="_blank"
        rel="noopener noreferrer"
        class="studio-link"
      >
        <span>Google AI Studio</span>
        <Icon name="link" size={14} />
      </a>
    </li>
    <li>Create API key</li>
    <li>Paste below</li>
  </ol>

  <div class="field-group">
    <label for="gemini-api-key" class="field-label">Gemini API key</label>
    <div class="key-input-row">
      <input
        bind:this={inputEl}
        id="gemini-api-key"
        name="geminiApiKey"
        type={showKey ? 'text' : 'password'}
        class="field key-input"
        placeholder={hasExistingKey ? 'New API key' : 'AIza…'}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="none"
        spellcheck="false"
        enterkeyhint="done"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby="gemini-key-status"
        bind:value={keyInput}
        oninput={() => {
          if (error) error = '';
        }}
      />
      <button
        type="button"
        class="btn btn-icon key-toggle"
        aria-pressed={showKey}
        aria-label={showKey ? 'Hide API key' : 'Show API key'}
        title={showKey ? 'Hide API key' : 'Show API key'}
        onclick={() => (showKey = !showKey)}
      >
        <Icon name={showKey ? 'eye-off' : 'eye'} size={18} />
      </button>
    </div>
  </div>

  <div class="key-options-row">
    <label class="remember-row">
      <input type="checkbox" bind:checked={rememberOnDevice} />
      <span>Save encrypted locally</span>
    </label>

    {#if hasExistingKey}
      <button
        type="button"
        class="btn btn-danger btn-sm"
        disabled={saving}
        onclick={handleForget}
      >
        Forget Key
      </button>
    {/if}
  </div>

  <div
    id="gemini-key-status"
    class={['status-slot', error && 'is-error']}
    role={error ? 'alert' : 'status'}
    aria-live="polite"
  >
    {#if error}
      <Icon name="warning" size={15} />
      <span>{error}</span>
    {:else if notice}
      <span>{notice}</span>
    {/if}
  </div>
</form>

<style>
  .key-step {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .guide-steps {
    margin: 0;
    padding: 0.65rem 0.85rem 0.65rem 1.85rem;
    background: var(--surface-bright);
    border: 1.5px solid var(--border);
    border-radius: var(--radius-md);
    display: grid;
    gap: 0.25rem;
    font-size: 0.9rem;
  }

  .studio-link {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-weight: var(--font-body-bold-weight);
  }

  .field-group {
    display: grid;
    gap: 0.35rem;
  }

  .field-label {
    font-weight: var(--font-body-bold-weight);
    font-size: 0.88rem;
  }

  .key-input-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.4rem;
    align-items: stretch;
  }

  .key-input {
    font-family: var(--font-mono);
    font-size: max(1rem, 1em);
  }

  .key-toggle {
    min-inline-size: 2.75rem;
  }

  .key-options-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .remember-row {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.88rem;
    cursor: pointer;
  }

  .status-slot {
    min-block-size: 1.45rem;
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.86rem;
    color: var(--ink-muted);
  }

  .status-slot.is-error {
    color: var(--danger);
    font-weight: var(--font-body-bold-weight);
  }
</style>
