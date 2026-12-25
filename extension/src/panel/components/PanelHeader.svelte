<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    busy: boolean;
    highlightAction: boolean;
    onDownloadRecipe: () => void;
  }

  const { busy, highlightAction, onDownloadRecipe }: Props = $props();
</script>

<header class="panel-header on-dark">
  <div class="header-row">
    <h1 class="wordmark">Mize</h1>

    <button
      type="button"
      class={['hdr-action', highlightAction && 'is-highlighted']}
      disabled={busy}
      aria-label="Download Recipe"
      title="Download Recipe"
      onclick={onDownloadRecipe}
    >
      <Icon name="book-bookmark" size={22} />
    </button>
  </div>

  <div class="header-tri-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>
</header>

<style>
  .panel-header {
    position: relative;
    background: var(--spine-bg);
    color: var(--spine-ink);
  }

  .header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-block-size: calc(var(--mobile-nav-height) - 12px);
    padding: 0.3rem 0.75rem;
  }

  .wordmark {
    display: inline-block;
    font-family: var(--font-wordmark);
    font-weight: var(--font-wordmark-weight);
    font-synthesis-weight: none;
    font-variant-ligatures: common-ligatures;
    font-feature-settings: var(--font-wordmark-features);
    font-size: 2.25rem;
    line-height: 0.85;
    text-transform: uppercase;
    color: var(--spine-ink);
    transform: translateY(0.03em);
    flex-shrink: 0;
  }

  .header-tri-stripe {
    display: grid;
    grid-template-rows: repeat(3, 4px);
    block-size: 12px;
  }

  .header-tri-stripe .s1 {
    background: var(--spine-roast);
  }

  .header-tri-stripe .s2 {
    background: var(--spine-orange);
  }

  .header-tri-stripe .s3 {
    background: var(--spine-gold);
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
