<script lang="ts">
  /**
   * Dedicated Link (URL) import pane.
   * On native builds (`nativeUrlFetch`), includes a button to clear saved site logins
   * stored in the persistent-cookie authenticated capture WebView.
   */
  import { onMount } from 'svelte';
  import {
    clearNativeSiteLogins,
    isNativeUrlFetchActive,
  } from '$lib/import/native-url';
  import { FEATURE_NATIVE_URL_FETCH } from '$lib/platform/features';

  interface Props {
    value: string;
    busy: boolean;
    onChange: (value: string) => void;
  }

  const { value, busy, onChange }: Props = $props();

  let inputEl = $state<HTMLInputElement>();
  let clearingLogins = $state(false);
  let clearFeedback = $state('');

  const showClearLogins = $derived(
    FEATURE_NATIVE_URL_FETCH && isNativeUrlFetchActive(),
  );

  onMount(() => {
    inputEl?.focus();
  });

  async function handleClearSiteLogins(): Promise<void> {
    if (clearingLogins || busy) return;
    clearingLogins = true;
    clearFeedback = '';
    try {
      await clearNativeSiteLogins();
      clearFeedback = 'Saved site logins cleared.';
    } catch {
      clearFeedback = 'Could not clear saved site logins.';
    } finally {
      clearingLogins = false;
    }
  }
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

  {#if showClearLogins}
    <div class="native-logins-row">
      <p class="native-hint">
        Subscriber-only recipe sites open in a sign-in sheet so you only log in once.
      </p>
      <div class="native-logins-actions">
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          disabled={busy || clearingLogins}
          onclick={() => void handleClearSiteLogins()}
        >
          {clearingLogins ? 'Clearing…' : 'Clear saved site logins'}
        </button>
        {#if clearFeedback}
          <span class="clear-feedback" role="status" aria-live="polite">
            {clearFeedback}
          </span>
        {/if}
      </div>
    </div>
  {/if}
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

  .native-logins-row {
    margin-block-start: 0.5rem;
    display: grid;
    gap: 0.45rem;
  }

  .native-hint {
    font-size: 0.82rem;
    line-height: 1.45;
    color: var(--ink-muted);
  }

  .native-logins-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .clear-feedback {
    font-size: 0.82rem;
    color: var(--ink-muted);
  }
</style>
