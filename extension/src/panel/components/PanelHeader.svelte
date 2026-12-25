<script lang="ts">
  interface Props {
    host: string;
  }

  const { host }: Props = $props();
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
    padding: 0.65rem 0.75rem;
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
</style>
