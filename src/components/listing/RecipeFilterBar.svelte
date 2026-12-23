<script lang="ts">
  /**
   * Unified recipe filter and sort bar inspired by magicmonster.fun/equipment.
   * Uses semantic <search>, pill-height controls, clearable segmented radios,
   * an anchored equipment popover, dynamic option availability, and zero-shift reset/count.
   */
  import type { Difficulty } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import EquipmentPopover, {
    type EquipmentOption,
  } from './EquipmentPopover.svelte';
  import RadioSegment, { type SegmentOption } from './RadioSegment.svelte';

  export type SortDim = 'recent' | 'name' | 'rating';
  export type SortDir = 'asc' | 'desc';

  interface Props {
    query: string;
    onlyFavorites: boolean;
    difficulty: '' | Difficulty;
    minRating: '' | '3' | '4' | '4.5';
    selectedEquipment: string[];
    equipmentOptions: readonly EquipmentOption[];
    difficultyDisabled: Record<Difficulty, boolean>;
    ratingDisabled: Record<'3' | '4' | '4.5', boolean>;
    sortDim: SortDim;
    sortDir: SortDir;
    shownCount: number;
    totalCount: number;
    hasFilters: boolean;
    onQuery: (v: string) => void;
    onToggleFavorites: () => void;
    onDifficulty: (v: '' | Difficulty) => void;
    onMinRating: (v: '' | '3' | '4' | '4.5') => void;
    onToggleEquipment: (v: string) => void;
    onSortDim: (v: SortDim) => void;
    onToggleSortDir: () => void;
    onReset: () => void;
  }

  const {
    query,
    onlyFavorites,
    difficulty,
    minRating,
    selectedEquipment,
    equipmentOptions,
    difficultyDisabled,
    ratingDisabled,
    sortDim,
    sortDir,
    shownCount,
    totalCount,
    hasFilters,
    onQuery,
    onToggleFavorites,
    onDifficulty,
    onMinRating,
    onToggleEquipment,
    onSortDim,
    onToggleSortDir,
    onReset,
  }: Props = $props();

  const difficultyOptions = $derived<SegmentOption[]>([
    { value: 'easy', label: 'Easy', disabled: difficultyDisabled.easy },
    { value: 'medium', label: 'Medium', disabled: difficultyDisabled.medium },
    { value: 'hard', label: 'Hard', disabled: difficultyDisabled.hard },
  ]);

  const ratingOptions = $derived<SegmentOption[]>([
    { value: '3', label: '3+', icon: 'star', disabled: ratingDisabled['3'] },
    { value: '4', label: '4+', icon: 'star', disabled: ratingDisabled['4'] },
    { value: '4.5', label: '4.5+', icon: 'star', disabled: ratingDisabled['4.5'] },
  ]);

  const sortOptions: SegmentOption[] = [
    { value: 'recent', label: 'Recent' },
    { value: 'name', label: 'Name' },
    { value: 'rating', label: 'Rating' },
  ];

  let liveCount = $state('');
  $effect(() => {
    const text = `Showing ${shownCount} of ${totalCount}`;
    const t = setTimeout(() => (liveCount = text), 350);
    return () => clearTimeout(t);
  });
</script>

<search class="list-toolbar">
  <div class="tb-row">
    <label class="search">
      <Icon name="search" size={16} />
      <input
        type="search"
        value={query}
        placeholder="Search"
        autocomplete="off"
        aria-label="Search recipes"
        oninput={(e) => onQuery((e.currentTarget as HTMLInputElement).value)}
      />
    </label>

    <label class="fav-chip">
      <input
        type="checkbox"
        class="sr-only"
        checked={onlyFavorites}
        onchange={onToggleFavorites}
      />
      <Icon name={onlyFavorites ? 'heart-filled' : 'heart'} size={16} />
      <span>Favorites</span>
    </label>

    {#if equipmentOptions.length > 0}
      <EquipmentPopover
        options={equipmentOptions}
        selected={selectedEquipment}
        onToggle={onToggleEquipment}
      />
    {/if}

    <RadioSegment
      name="recipe-difficulty"
      label="Filter by difficulty"
      options={difficultyOptions}
      value={difficulty}
      onPick={(v) => onDifficulty(v as '' | Difficulty)}
    />

    <RadioSegment
      name="recipe-rating"
      label="Filter by minimum rating"
      options={ratingOptions}
      value={minRating}
      onPick={(v) => onMinRating(v as '' | '3' | '4' | '4.5')}
    />

    <div class="sort-group">
      <RadioSegment
        name="recipe-sort"
        label="Sort by"
        options={sortOptions}
        value={sortDim}
        clearable={false}
        onPick={(v) => onSortDim(v as SortDim)}
      />

      <button
        type="button"
        class="dir-btn"
        title={sortDir === 'asc' ? 'Ascending' : 'Descending'}
        aria-label="Toggle sort direction"
        onclick={onToggleSortDir}
      >
        <Icon name={sortDir === 'asc' ? 'up' : 'down'} size={17} />
      </button>
    </div>

    <div class="tb-meta">
      <span class="count tabular" aria-hidden="true">
        <strong>{shownCount}</strong> / {totalCount}
      </span>
      <span class="sr-only" aria-live="polite">{liveCount}</span>

      <button
        type="button"
        class="reset-btn"
        disabled={!hasFilters}
        title="Reset filters"
        aria-label="Reset filters"
        onclick={onReset}
      >
        <Icon name="reset" size={16} />
      </button>
    </div>
  </div>
</search>

<style>
  .list-toolbar {
    --tb-height: 2.25rem;
    border-block-end: 1px solid var(--border);
    padding-block: 0 0.75rem;
  }

  @media (max-width: 719px), (pointer: coarse) {
    .list-toolbar {
      --tb-height: 2.65rem;
    }
  }

  .tb-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .search {
    flex: 1 0 13rem;
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 0.45rem;
    block-size: var(--tb-height);
    padding-inline: 0.7rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink-muted);
  }

  .search:focus-within {
    border-color: var(--ink);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .search input {
    min-inline-size: 0;
    border: 0;
    outline: 0;
    box-shadow: none;
    background: transparent;
    color: var(--ink);
    font-size: 0.92rem;
  }

  .fav-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    block-size: var(--tb-height);
    padding: 0 0.75rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    cursor: pointer;
    transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
  }

  .fav-chip:not(:has(input:checked)):hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .fav-chip:has(input:checked) {
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-ink);
  }

  .fav-chip:has(input:checked) :global(.icon) {
    color: var(--favorite-dark);
  }

  .fav-chip:has(input:focus-visible) {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .sort-group {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }

  .dir-btn,
  .reset-btn {
    display: inline-grid;
    place-items: center;
    inline-size: var(--tb-height);
    block-size: var(--tb-height);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease;
  }

  .dir-btn:hover:not(:disabled),
  .reset-btn:hover:not(:disabled) {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .reset-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .tb-meta {
    margin-inline-start: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.82rem;
    color: var(--ink-muted);
    white-space: nowrap;
  }

  .count strong {
    display: inline-block;
    min-inline-size: 2ch;
    text-align: right;
    color: var(--accent);
  }
</style>
