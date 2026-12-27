<script lang="ts">
  /**
   * Official Google Material Symbols Rounded icons bundled offline via @material-symbols/svg-400.
   */
  import menuBookSvg from '@material-symbols/svg-400/rounded/menu_book.svg?raw';
  import skilletSvg from '@material-symbols/svg-400/rounded/skillet.svg?raw';
  import cookingSvg from '@material-symbols/svg-400/rounded/cooking.svg?raw';
  import restaurantSvg from '@material-symbols/svg-400/rounded/restaurant.svg?raw';
  import shoppingCartSvg from '@material-symbols/svg-400/rounded/shopping_cart.svg?raw';
  import shoppingCartFillSvg from '@material-symbols/svg-400/rounded/shopping_cart-fill.svg?raw';
  import addShoppingCartSvg from '@material-symbols/svg-400/rounded/add_shopping_cart.svg?raw';
  import shoppingCartCheckoutSvg from '@material-symbols/svg-400/rounded/shopping_cart_checkout.svg?raw';
  import shoppingCartOffSvg from '@material-symbols/svg-400/rounded/shopping_cart_off.svg?raw';
  import filterListSvg from '@material-symbols/svg-400/rounded/filter_list.svg?raw';
  import syncSvg from '@material-symbols/svg-400/rounded/sync.svg?raw';
  import addSvg from '@material-symbols/svg-400/rounded/add.svg?raw';
  import editSvg from '@material-symbols/svg-400/rounded/edit.svg?raw';
  import deleteSvg from '@material-symbols/svg-400/rounded/delete.svg?raw';
  import favoriteSvg from '@material-symbols/svg-400/rounded/favorite.svg?raw';
  import favoriteFillSvg from '@material-symbols/svg-400/rounded/favorite-fill.svg?raw';
  import searchSvg from '@material-symbols/svg-400/rounded/search.svg?raw';
  import closeSvg from '@material-symbols/svg-400/rounded/close.svg?raw';
  import checkSvg from '@material-symbols/svg-400/rounded/check.svg?raw';
  import coffeeSvgRaw from '@material-symbols/svg-400/rounded/coffee.svg?raw';
  import coffeeFillSvgRaw from '@material-symbols/svg-400/rounded/coffee-fill.svg?raw';
  import restartAltSvg from '@material-symbols/svg-400/rounded/restart_alt.svg?raw';
  import arrowUpSvg from '@material-symbols/svg-400/rounded/keyboard_arrow_up.svg?raw';
  import arrowDownSvg from '@material-symbols/svg-400/rounded/keyboard_arrow_down.svg?raw';
  import arrowUpwardSvg from '@material-symbols/svg-400/rounded/arrow_upward.svg?raw';
  import arrowDownwardSvg from '@material-symbols/svg-400/rounded/arrow_downward.svg?raw';
  import chevronLeftSvg from '@material-symbols/svg-400/rounded/chevron_left.svg?raw';
  import chevronRightSvg from '@material-symbols/svg-400/rounded/chevron_right.svg?raw';
  import uploadSvg from '@material-symbols/svg-400/rounded/upload.svg?raw';
import uploadFileSvg from '@material-symbols/svg-400/rounded/upload_file.svg?raw';
import urlLinkSvg from '@material-symbols/svg-400/rounded/link.svg?raw';
import scanSvg from '@material-symbols/svg-400/rounded/document_scanner.svg?raw';
import notesSvg from '@material-symbols/svg-400/rounded/notes.svg?raw';
  import downloadSvg from '@material-symbols/svg-400/rounded/download.svg?raw';
  import openInNewSvg from '@material-symbols/svg-400/rounded/open_in_new.svg?raw';
import photoCameraSvg from '@material-symbols/svg-400/rounded/photo_camera.svg?raw';
import starFillSvg from '@material-symbols/svg-400/rounded/star-fill.svg?raw';
import refreshSvg from '@material-symbols/svg-400/rounded/refresh.svg?raw';
import checklistSvg from '@material-symbols/svg-400/rounded/checklist.svg?raw';
import checklistFillSvg from '@material-symbols/svg-400/rounded/checklist-fill.svg?raw';
import calendarTodaySvg from '@material-symbols/svg-400/rounded/calendar_today.svg?raw';
import scheduleSvg from '@material-symbols/svg-400/rounded/schedule.svg?raw';
import tuneSvg from '@material-symbols/svg-400/rounded/tune.svg?raw';
import ovenSvg from '@material-symbols/svg-400/rounded/oven.svg?raw';
import warningSvg from '@material-symbols/svg-400/rounded/warning.svg?raw';
import keySvg from '@material-symbols/svg-400/rounded/key.svg?raw';
import visibilitySvg from '@material-symbols/svg-400/rounded/visibility.svg?raw';
import visibilityOffSvg from '@material-symbols/svg-400/rounded/visibility_off.svg?raw';
import addPhotoSvg from '@material-symbols/svg-400/rounded/add_photo_alternate.svg?raw';
import lockSvg from '@material-symbols/svg-400/rounded/lock.svg?raw';
import lockOpenRightSvg from '@material-symbols/svg-400/rounded/lock_open_right.svg?raw';
import shareSvg from '@material-symbols/svg-400/rounded/share.svg?raw';
import contentPasteSvg from '@material-symbols/svg-400/rounded/content_paste.svg?raw';
import contentCopySvg from '@material-symbols/svg-400/rounded/content_copy.svg?raw';
import attachMoneySvg from '@material-symbols/svg-400/rounded/attach_money.svg?raw';
import moneyOffSvg from '@material-symbols/svg-400/rounded/money_off.svg?raw';
import menuSvg from '@material-symbols/svg-400/rounded/menu.svg?raw';
import cloudSvg from '@material-symbols/svg-400/rounded/cloud.svg?raw';
import devicesSvg from '@material-symbols/svg-400/rounded/devices.svg?raw';
import historySvg from '@material-symbols/svg-400/rounded/history.svg?raw';
import commentSvg from '@material-symbols/svg-400/rounded/comment.svg?raw';
import { BOOK_BOOKMARK_SVG } from './composite-icons';

  export type IconName =
    | 'book'
    | 'book-bookmark'
    | 'restaurant'
    | 'utensils'
    | 'cart'
    | 'cart-filled'
    | 'cart-add'
    | 'cart-checkout'
    | 'cart-off'
    | 'filter'
    | 'sync'
    | 'plus'
    | 'edit'
    | 'trash'
    | 'heart'
    | 'heart-filled'
    | 'search'
    | 'close'
    | 'check'
    | 'coffee'
    | 'coffee-filled'
    | 'reset'
    | 'up'
    | 'down'
    | 'arrow-up'
    | 'arrow-down'
    | 'left'
    | 'right'
    | 'upload'
    | 'upload-file'
    | 'url'
    | 'scan'
    | 'notes'
    | 'download'
    | 'link'
    | 'flame'
    | 'camera'
    | 'star'
    | 'refresh'
    | 'checklist'
    | 'checklist-filled'
    | 'calendar'
    | 'schedule'
    | 'tune'
    | 'oven'
    | 'warning'
    | 'key'
    | 'eye'
    | 'eye-off'
    | 'photo-add'
    | 'lock'
    | 'lock-open-right'
    | 'share'
    | 'paste'
    | 'copy'
    | 'money'
    | 'money-off'
    | 'menu'
    | 'cloud'
    | 'devices'
    | 'history'
    | 'comment';

  interface Props {
    name: IconName;
    size?: number;
  }

  const { name, size = 18 }: Props = $props();

  const STEAM_PATHS =
    '<path d="M302-900q-28-40 0-80t0-80M442-900q-28-45 0-90t0-90M582-900q-28-40 0-80t0-80" fill="none" stroke="currentColor" stroke-width="58" stroke-linecap="round"/>';
  const coffeeSvg = coffeeSvgRaw.replace(
    'viewBox="0 -960 960 960"',
    'viewBox="0 -1110 1040 1040"',
  );
  const coffeeFilledSvg = coffeeFillSvgRaw
    .replace('viewBox="0 -960 960 960"', 'viewBox="0 -1110 1040 1040"')
    .replace('</svg>', `${STEAM_PATHS}</svg>`);

  const SVGS: Record<IconName, string> = {
    book: menuBookSvg,
    'book-bookmark': BOOK_BOOKMARK_SVG,
    restaurant: restaurantSvg,
    utensils: skilletSvg,
    flame: cookingSvg,
    cart: shoppingCartSvg,
    'cart-filled': shoppingCartFillSvg,
    'cart-add': addShoppingCartSvg,
    'cart-checkout': shoppingCartCheckoutSvg,
    'cart-off': shoppingCartOffSvg,
    filter: filterListSvg,
    sync: syncSvg,
    plus: addSvg,
    edit: editSvg,
    trash: deleteSvg,
    heart: favoriteSvg,
    'heart-filled': favoriteFillSvg,
    search: searchSvg,
    close: closeSvg,
    check: checkSvg,
    coffee: coffeeSvg,
    'coffee-filled': coffeeFilledSvg,
    reset: restartAltSvg,
    up: arrowUpSvg,
    down: arrowDownSvg,
    'arrow-up': arrowUpwardSvg,
    'arrow-down': arrowDownwardSvg,
    left: chevronLeftSvg,
    right: chevronRightSvg,
    upload: uploadSvg,
    'upload-file': uploadFileSvg,
    url: urlLinkSvg,
    scan: scanSvg,
    notes: notesSvg,
    download: downloadSvg,
    link: openInNewSvg,
    camera: photoCameraSvg,
    star: starFillSvg,
    refresh: refreshSvg,
    checklist: checklistSvg,
    'checklist-filled': checklistFillSvg,
    calendar: calendarTodaySvg,
    schedule: scheduleSvg,
    tune: tuneSvg,
    oven: ovenSvg,
    warning: warningSvg,
    key: keySvg,
    eye: visibilitySvg,
    'eye-off': visibilityOffSvg,
    'photo-add': addPhotoSvg,
    lock: lockSvg,
    'lock-open-right': lockOpenRightSvg,
    share: shareSvg,
    paste: contentPasteSvg,
    copy: contentCopySvg,
    money: attachMoneySvg,
    'money-off': moneyOffSvg,
    menu: menuSvg,
    cloud: cloudSvg,
    devices: devicesSvg,
    history: historySvg,
    comment: commentSvg,
  };
</script>

<span
  class="icon"
  aria-hidden="true"
  style={`--icon-size: ${size}px;`}
>
  {@html SVGS[name]}
</span>

<style>
  .icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--icon-size);
    block-size: var(--icon-size);
    flex-shrink: 0;
  }

  .icon :global(svg) {
    display: block;
    inline-size: 100%;
    block-size: 100%;
    fill: currentColor;
  }
</style>
