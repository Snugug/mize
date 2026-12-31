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
    unavailableModes?: ReadonlySet<ImportMode>;
    onSelect: (mode: ImportMode) => void;
  }

  const { mode, busy, unavailableModes, onSelect }: Props = $props();

  const BASE_MODES: ReadonlyArray<ModalRailItem<ImportMode>> = [
    { id: 'file', label: 'File', icon: 'upload-file' },
    { id: 'url', label: 'Link', icon: 'url' },
    { id: 'scan', label: 'Scan', icon: 'scan' },
    { id: 'text', label: 'Text', icon: 'notes' },
  ];

  const railModes = $derived<ReadonlyArray<ModalRailItem<ImportMode>>>(
    BASE_MODES.map((item) =>
      unavailableModes?.has(item.id)
        ? {
            ...item,
            unavailable: true,
            unavailableTitle: 'On-device AI is not available on this device',
          }
        : item,
    ),
  );

  const KEY_ITEM: ModalRailItem<ImportMode> = {
    id: 'key',
    label: 'API Key',
    icon: 'key',
  };
</script>

<ModalModeRail
  items={railModes}
  activeId={mode}
  ariaLabel="Import source"
  disabled={busy}
  footerItem={FEATURE_BYOK_GEMINI ? KEY_ITEM : undefined}
  idPrefix="import"
  {onSelect}
/>
