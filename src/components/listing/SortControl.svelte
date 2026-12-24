<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';
  import FilterSelect, {
    type FilterSelectOption,
  } from './FilterSelect.svelte';

  export type SortDim = 'recent' | 'name' | 'rating';
  export type SortDir = 'asc' | 'desc';

  interface Props {
    sortDim: SortDim;
    sortDir: SortDir;
    onSortDim: (v: SortDim) => void;
    onToggleSortDir: () => void;
  }

  const { sortDim, sortDir, onSortDim, onToggleSortDir }: Props = $props();

  const sortOptions: FilterSelectOption[] = [
    { value: 'recent', label: 'Recent' },
    { value: 'name', label: 'Name' },
    { value: 'rating', label: 'Rating' },
  ];
</script>

<div class="sort-group">
  <FilterSelect
    label="Sort"
    options={sortOptions}
    value={sortDim}
    clearable={false}
    showActiveFill={false}
    joinedEnd
    onPick={(v) => onSortDim(v as SortDim)}
  />

  <button
    type="button"
    class="dir-btn"
    title={sortDir === 'asc' ? 'Ascending' : 'Descending'}
    aria-label="Toggle sort direction"
    onclick={onToggleSortDir}
  >
    <Icon name={sortDir === 'asc' ? 'up' : 'down'} size={16} />
  </button>
</div>

<style>
  .sort-group {
    display: inline-flex;
    align-items: center;
  }

  .dir-btn {
    display: inline-grid;
    place-items: center;
    inline-size: var(--tb-height, 2.15rem);
    block-size: var(--tb-height, 2.15rem);
    border: 1px solid var(--border-strong);
    border-inline-start: 0;
    border-radius: var(--radius-md);
    border-start-start-radius: 0;
    border-end-start-radius: 0;
    background: var(--surface);
    color: var(--ink);
    transition: background-color 120ms ease, border-color 120ms ease,
      color 120ms ease;
  }

  .dir-btn:hover:not(:disabled) {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }
</style>
