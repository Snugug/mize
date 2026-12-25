<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';
  import type { RecipeIconName } from '$components/ui/composite-icons';

  interface Props {
    host: string;
    recipeIcon: RecipeIconName;
    busy: boolean;
    highlightAction: boolean;
    onDownloadRecipe: () => void;
  }

  const {
    host,
    recipeIcon,
    busy,
    highlightAction,
    onDownloadRecipe,
  }: Props = $props();
</script>

<header class="panel-header on-dark">
  <div class="header-row">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true"></span>
      <h1 class="wordmark">Mize</h1>
      {#if host}
        <span class="host-pill" title={host}>{host}</span>
      {/if}
    </div>

    <button
      type="button"
      class={['hdr-action', highlightAction && 'is-highlighted']}
      disabled={busy}
      aria-label="Download Recipe"
      title="Download Recipe"
      onclick={onDownloadRecipe}
    >
      <Icon name={recipeIcon} size={22} />
    </button>
  </div>
</header>

<style>
  .panel-header {
    position: relative;
    background: var(--spine-bg);
    color: var(--spine-ink);
    border-block-end: 2px solid var(--spine-orange);
  }

  .header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-block-size: 3.1rem;
    padding: 0.35rem 0.75rem;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-inline-size: 0;
    flex: 1 1 auto;
  }

  .brand-mark {
    inline-size: 0.75rem;
    block-size: 1.25rem;
    border-radius: 1px;
    background: linear-gradient(
      to bottom,
      var(--spine-gold) 0 33%,
      var(--spine-orange) 33% 66%,
      var(--accent) 66% 100%
    );
    flex-shrink: 0;
  }

  .wordmark {
    font-family: var(--font-wordmark);
    font-weight: var(--font-wordmark-weight);
    font-size: 1.05rem;
    line-height: 1.2;
    letter-spacing: 0.02em;
    flex-shrink: 0;
  }

  .host-pill {
    font-size: 0.75rem;
    color: var(--spine-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-inline-size: 0;
  }

  .hdr-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 2.5rem;
    block-size: 2.5rem;
    padding: 0;
    border: 1.5px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--spine-ink);
    flex-shrink: 0;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .hdr-action:hover:not(:disabled) {
    background: var(--spine-surface);
    border-color: var(--spine-gold);
    color: var(--spine-gold-bright);
  }

  .hdr-action.is-highlighted:not(:disabled) {
    background: var(--spine-gold);
    border-color: var(--spine-gold);
    color: var(--ink);
  }

  .hdr-action.is-highlighted:hover:not(:disabled) {
    background: var(--spine-gold-bright);
    border-color: var(--spine-gold-bright);
    color: var(--ink);
  }

  .hdr-action:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
