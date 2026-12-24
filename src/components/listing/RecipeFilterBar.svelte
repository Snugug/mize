<script lang="ts">
  /**
   * Compact recipe filter and sort bar.
   * Collapses single-select facets (Difficulty, Rating, Sort) into anchored popover
   * pickers matching EquipmentPopover so controls stay light and stack cleanly at any width.
   */
  import type { Difficulty } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import EquipmentPopover, {
    type EquipmentOption,
  } from './EquipmentPopover.svelte';
  import FilterSelect, {
    type FilterSelectOption,
  } from './FilterSelect.svelte';
  import SortControl, {
    type SortDim,
    type SortDir,
  } from './SortControl.svelte';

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

  const difficultyOptions = $derived<FilterSelectOption[]>([
    { value: 'easy', label: 'Easy', disabled: difficultyDisabled.easy },
    { value: 'medium', label: 'Medium', disabled: difficultyDisabled.medium },
    { value: 'hard', label: 'Hard', disabled: difficultyDisabled.hard },
  ]);

  const ratingOptions = $derived<FilterSelectOption[]>([
    { value: '3', label: '3+', icon: 'star', disabled: ratingDisabled['3'] },
    { value: '4', label: '4+', icon: 'star', disabled: ratingDisabled['4'] },
    { value: '4.5', label: '4.5+', icon: 'star', disabled: ratingDisabled['4.5'] },
  ]);

  let liveCount = $state('');
  $effect(() => {
    const text = `Showing ${shownCount} of ${totalCount}`;
    const t = setTimeout(() => (liveCount = text), 350);
    return () => clearTimeout(t);
  });
</script>

<search class="list-toolbar">
  <div class="tb-grid">
    <label class="search">
      <Icon name="search" size={15} />
      <input
        type="search"
        value={query}
        placeholder="Search"
        autocomplete="off"
        aria-label="Search recipes"
        oninput={(e) => onQuery((e.currentTarget as HTMLInputElement).value)}
      />
    </label>

    <div class="tb-filters">
      <label class="fav-chip" title="Favorites">
        <input
          type="checkbox"
          class="sr-only"
          checked={onlyFavorites}
          onchange={onToggleFavorites}
        />
        <Icon name={onlyFavorites ? 'heart-filled' : 'heart'} size={15} />
        <span class="fav-label">Favorites</span>
      </label>

      {#if equipmentOptions.length > 0}
        <EquipmentPopover
          options={equipmentOptions}
          selected={selectedEquipment}
          onToggle={onToggleEquipment}
        />
      {/if}

      <FilterSelect
        label="Difficulty"
        options={difficultyOptions}
        value={difficulty}
        onPick={(v) => onDifficulty(v as '' | Difficulty)}
      />

      <FilterSelect
        label="Rating"
        options={ratingOptions}
        value={minRating}
        onPick={(v) => onMinRating(v as '' | '3' | '4' | '4.5')}
      />

      <SortControl {sortDim} {sortDir} {onSortDim} {onToggleSortDir} />

      <button
        type="button"
        class="reset-btn"
        disabled={!hasFilters}
        title="Reset filters"
        aria-label="Reset filters"
        onclick={onReset}
      >
        <Icon name="reset" size={15} />
      </button>
    </div>

    <span class="sr-only" aria-live="polite">{liveCount}</span>
  </div>
</search>

<style>
  .list-toolbar {
    container: filter-bar / inline-size;
    --tb-height: 2.15rem;
    border-block-end: 1px solid var(--border);
    padding-block: 0 0.7rem;
  }

  @media (pointer: coarse) {
    .list-toolbar {
      --tb-height: 2.5rem;
    }
  }

  .tb-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      'search'
      'filters';
    align-items: center;
    gap: 0.45rem 0.5rem;
  }

  .search {
    grid-area: search;
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 0.4rem;
    block-size: var(--tb-height);
    padding-inline: 0.65rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink-muted);
    min-inline-size: 0;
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
    font-size: 0.9rem;
  }

  .tb-filters {
    grid-area: filters;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    min-inline-size: 0;
  }

  .fav-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    block-size: var(--tb-height);
    padding: 0 0.65rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    white-space: nowrap;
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

  .reset-btn {
    display: inline-grid;
    place-items: center;
    margin-inline-start: auto;
    inline-size: var(--tb-height);
    block-size: var(--tb-height);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    transition: background-color 120ms ease, border-color 120ms ease,
      color 120ms ease, opacity 120ms ease;
  }

  .reset-btn:hover:not(:disabled) {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .reset-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  @container filter-bar (inline-size < 25rem) {
    .tb-filters {
      gap: 0.25rem;
    }

    .fav-label {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .fav-chip {
      padding: 0;
      inline-size: var(--tb-height);
      justify-content: center;
    }
  }

  @container filter-bar (inline-size >= 48rem) {
    .tb-grid {
      grid-template-columns: minmax(11rem, 1fr) auto;
      grid-template-areas: 'search filters';
      gap: 0.5rem;
    }
  }
</style>
