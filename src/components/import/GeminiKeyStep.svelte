<script lang="ts">
  /**
   * Guided Google AI Studio Gemini API key onboarding and management step.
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
    onBack?: () => void;
  }

  const {
    keyStatus,
    notice = '',
    saving = false,
    onSave,
    onForget,
    onBack,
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
      error = 'Paste your Gemini API key to continue.';
      inputEl?.focus();
      return;
    }
    if (trimmed.length < 16 || /\s/.test(trimmed)) {
      error = 'That does not look like a valid Gemini API key.';
      inputEl?.focus();
      return;
    }
    error = '';
    try {
      await onSave(trimmed, rememberOnDevice);
      keyInput = '';
      showKey = false;
    } catch (err) {
      error =
        err instanceof Error ? err.message : 'Could not save API key.';
    }
  }

  async function handleForget(): Promise<void> {
    error = '';
    keyInput = '';
    await onForget();
    inputEl?.focus();
  }
</script>

<form class="key-step" onsubmit={handleSubmit} novalidate>
  <ol class="guide-steps">
    <li>
      Open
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
    <li>Select <strong>Create API key</strong> and copy it.</li>
    <li>Paste it below to start importing recipes.</li>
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
        placeholder={hasExistingKey
          ? 'Paste a new Gemini API key'
          : 'AIza…'}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="none"
        spellcheck="false"
        enterkeyhint="done"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby="gemini-key-hint gemini-key-status"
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
    <p id="gemini-key-hint" class="hint-line">
      <Icon name="lock" size={14} />
      <span>Encrypted locally on this device — never synced or exported.</span>
    </p>
  </div>

  <label class="remember-row">
    <input type="checkbox" bind:checked={rememberOnDevice} />
    <span>Save encrypted on this device</span>
  </label>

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

  <div class="step-actions">
    <div class="left-actions">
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

    <div class="right-actions">
      {#if hasExistingKey && onBack}
        <button
          type="button"
          class="btn btn-ghost"
          disabled={saving}
          onclick={onBack}
        >
          Back
        </button>
      {/if}
      <button type="submit" class="btn btn-primary" disabled={saving}>
        {saving ? 'Saving…' : 'Save & Continue'}
      </button>
    </div>
  </div>
</form>

<style>
  .key-step {
    display: grid;
    gap: var(--space-3);
  }

  .guide-steps {
    margin: 0;
    padding: var(--space-3) var(--space-3) var(--space-3) 1.85rem;
    background: var(--surface-bright);
    border: 1.5px solid var(--border);
    border-radius: var(--radius-md);
    display: grid;
    gap: 0.4rem;
    font-size: 0.92rem;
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
    font-size: 0.9rem;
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

  .hint-line {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.82rem;
    color: var(--ink-muted);
  }

  .remember-row {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    font-size: 0.9rem;
    cursor: pointer;
    justify-self: start;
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

  .step-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding-block-start: var(--space-2);
    border-block-start: 1px solid var(--border);
  }

  .left-actions,
  .right-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }
</style>
