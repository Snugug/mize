// @vitest-environment happy-dom
import { mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { importRecipeBookMock, loadCookbookMock } = vi.hoisted(() => ({
  importRecipeBookMock: vi.fn(),
  loadCookbookMock: vi.fn(async () => {}),
}));

vi.mock('$lib/sync/session.svelte', () => ({
  exportRecipeBook: vi.fn(async () => 'shared'),
  importRecipeBook: importRecipeBookMock,
}));

vi.mock('$lib/state/cookbook.svelte', () => ({
  loadCookbook: loadCookbookMock,
}));

import ImportFileStep from '$components/import/ImportFileStep.svelte';
import SyncFilePane, { type FilePaneState } from '$components/sync/SyncFilePane.svelte';

let mounted: Record<string, unknown> | null = null;

afterEach(() => {
  if (mounted) {
    unmount(mounted);
    mounted = null;
  }
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

function selectFile(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [file],
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('custom archive file pickers (iOS Files compatibility)', () => {
  it('omits accept on SyncFilePane input so iOS Files does not grey out .recipebook backups', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    mounted = mount(SyncFilePane, {
      target,
      props: { onStateChange: vi.fn() },
    });

    const input = target.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    expect(input?.hasAttribute('accept')).toBe(false);
  });

  it('omits accept on ImportFileStep input so iOS Files does not grey out .mizerecipe files', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    mounted = mount(ImportFileStep, {
      target,
      props: { busy: false, onSelectFile: vi.fn() },
    });

    const input = target.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    expect(input?.hasAttribute('accept')).toBe(false);
  });

  it('imports a valid .recipebook file and updates status in SyncFilePane', async () => {
    importRecipeBookMock.mockResolvedValueOnce({
      recipesMerged: 1,
      mealsMerged: 0,
      imagesMerged: 0,
      groceryMerged: false,
    });
    const states: FilePaneState[] = [];
    const target = document.createElement('div');
    document.body.appendChild(target);
    mounted = mount(SyncFilePane, {
      target,
      props: { onStateChange: (state) => states.push(state) },
    });

    const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(
      ['{"version":1,"recipes":[],"meals":[],"images":[]}'],
      'mize-cookbook-2026-12-26.recipebook',
      { type: '' },
    );
    selectFile(input, file);

    await vi.waitFor(() => {
      expect(target.querySelector('[role="status"]')?.textContent?.trim()).toMatch(/Imported/);
    });
    expect(importRecipeBookMock).toHaveBeenCalledWith(file);
    expect(loadCookbookMock).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toEqual({ busy: false, error: '' });
  });

  it('reports an error state when a non-archive file is chosen in SyncFilePane', async () => {
    importRecipeBookMock.mockRejectedValueOnce(new TypeError('Invalid archive'));
    const states: FilePaneState[] = [];
    const target = document.createElement('div');
    document.body.appendChild(target);
    mounted = mount(SyncFilePane, {
      target,
      props: { onStateChange: (state) => states.push(state) },
    });

    const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['not a recipebook'], 'notes.txt', {
      type: 'text/plain',
    });
    selectFile(input, file);

    await vi.waitFor(() => {
      expect(states.at(-1)).toEqual({
        busy: false,
        error: 'Invalid backup or recipe file.',
      });
    });
  });

  it('forwards selected file to onSelectFile in ImportFileStep', () => {
    const onSelectFile = vi.fn();
    const target = document.createElement('div');
    document.body.appendChild(target);
    mounted = mount(ImportFileStep, {
      target,
      props: { busy: false, onSelectFile },
    });

    const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['{}'], 'pasta.mizerecipe', { type: '' });
    selectFile(input, file);

    expect(onSelectFile).toHaveBeenCalledTimes(1);
    expect(onSelectFile).toHaveBeenCalledWith(file);
  });
});
