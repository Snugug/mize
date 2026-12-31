<script lang="ts">
  /**
   * Wrapper around shared ModalModeRail for ImportRecipeDialog.
   */
  import ModalModeRail, {
    type ModalRailItem,
  } from '$components/ui/ModalModeRail.svelte';
  import type { ImportMode } from '$lib/import/dialog-controller.svelte';
  import { FEATURE_BYOK_GEMINI } from '$lib/platform/features';

  interface Props {
    mode: ImportMode;
    busy: boolean;
    onSelect: (mode: ImportMode) => void;
  }

  const { mode, busy, onSelect }: Props = $props();

  const RAIL_MODES: ReadonlyArray<ModalRailItem<ImportMode>> = [
    { id: 'file', label: 'File', icon: 'upload-file' },
    { id: 'url', label: 'Link', icon: 'url' },
    { id: 'scan', label: 'Scan', icon: 'scan' },
    { id: 'text', label: 'Text', icon: 'notes' },
  ];

  const KEY_ITEM: ModalRailItem<ImportMode> = {
    id: 'key',
    label: 'API Key',
    icon: 'key',
  };
</script>

<ModalModeRail
  items={RAIL_MODES}
  activeId={mode}
  ariaLabel="Import source"
  disabled={busy}
  footerItem={FEATURE_BYOK_GEMINI ? KEY_ITEM : undefined}
  idPrefix="import"
  {onSelect}
/>
