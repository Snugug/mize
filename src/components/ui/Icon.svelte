<script lang="ts">
  export type IconName =
    | 'book'
    | 'utensils'
    | 'cart'
    | 'sync'
    | 'plus'
    | 'edit'
    | 'trash'
    | 'heart'
    | 'heart-filled'
    | 'search'
    | 'close'
    | 'check'
    | 'sun'
    | 'reset'
    | 'up'
    | 'down'
    | 'paste'
    | 'upload'
    | 'download'
    | 'link'
    | 'back'
    | 'flame'
    | 'camera'
    | 'list';

  interface Props {
    name: IconName;
    size?: number;
  }

  const { name, size = 18 }: Props = $props();

  const PATHS: Record<IconName, string> = {
    book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5V5.5Zm0 12A2.5 2.5 0 0 1 6.5 15H20',
    utensils: 'M6 3v7a2 2 0 0 0 2 2v9M10 3v7M8 3v7M17 3c-1.5 2.5-2 5-2 8h2v10',
    cart: 'M3 4h2l2.4 10.5a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 7H6.2M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm9 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
    sync: 'M20 7v5h-5M4 17v-5h5M5.5 9A7 7 0 0 1 18.8 7.5L20 9M18.5 15A7 7 0 0 1 5.2 16.5L4 15',
    plus: 'M12 5v14M5 12h14',
    edit: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z',
    trash: 'M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13',
    heart: 'M12 20s-7-4.6-9-8.5C1.4 8.2 3.3 5 6.8 5c2 0 3.6 1 5.2 2.8C13.6 6 15.2 5 17.2 5c3.5 0 5.4 3.2 3.8 6.5C19 15.4 12 20 12 20Z',
    'heart-filled': 'M12 20s-7-4.6-9-8.5C1.4 8.2 3.3 5 6.8 5c2 0 3.6 1 5.2 2.8C13.6 6 15.2 5 17.2 5c3.5 0 5.4 3.2 3.8 6.5C19 15.4 12 20 12 20Z',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm9 2-4.3-4.3',
    close: 'M6 6l12 12M18 6 6 18',
    check: 'M5 13l4 4L19 7',
    sun: 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M17.7 6.3l-1.4 1.4M7.7 16.3l-1.4 1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
    reset: 'M4 12a8 8 0 1 0 2.3-5.6L4 9M4 4v5h5',
    up: 'M18 15l-6-6-6 6',
    down: 'M6 9l6 6 6-6',
    paste: 'M9 4h6v3H9V4ZM7 6H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-2',
    upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
    download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
    link: 'M10 14a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7l-1.4 1.4M14 10a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 0 0 5.7 5.7l1.4-1.4',
    back: 'M15 18l-6-6 6-6',
    flame: 'M12 3c2 3 6 5.5 6 10a6 6 0 1 1-12 0c0-2.4 1-4.5 2.5-6 0 2 1.2 3 2.5 3 0-2.5.4-5 1-7Z',
    camera: 'M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Zm8 9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  };
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill={name === 'heart-filled' ? 'currentColor' : 'none'}
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  class="icon"
>
  <path d={PATHS[name]} />
</svg>

<style>
  .icon {
    flex-shrink: 0;
    display: inline-block;
  }
</style>
