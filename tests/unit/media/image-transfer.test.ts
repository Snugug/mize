import { describe, expect, it, vi } from 'vitest';
import {
  getImageFileFromDataTransfer,
  mayCarryImage,
  readImageFromClipboard,
  resolveImageFromDataTransfer,
} from '$lib/media/image-transfer';

function fakeDataTransfer(opts: {
  files?: File[];
  items?: Array<{ kind: string; type: string; file?: File }>;
  types?: string[];
  data?: Record<string, string>;
}): DataTransfer {
  return {
    files: (opts.files ?? []) as unknown as FileList,
    items: (opts.items ?? []).map((item) => ({
      kind: item.kind,
      type: item.type,
      getAsFile: () => item.file ?? null,
    })) as unknown as DataTransferItemList,
    types: opts.types ?? [],
    getData: (type: string) => opts.data?.[type] ?? '',
  } as unknown as DataTransfer;
}

describe('image-transfer helpers', () => {
  it('extracts an image File synchronously from DataTransfer items or files', () => {
    const img = new File(['abc'], 'dish.png', { type: 'image/png' });
    const txt = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    const fromItems = fakeDataTransfer({
      items: [
        { kind: 'file', type: 'text/plain', file: txt },
        { kind: 'file', type: 'image/png', file: img },
      ],
    });
    expect(getImageFileFromDataTransfer(fromItems)).toBe(img);

    const fromFiles = fakeDataTransfer({ files: [txt, img] });
    expect(getImageFileFromDataTransfer(fromFiles)).toBe(img);

    expect(
      getImageFileFromDataTransfer(fakeDataTransfer({ files: [txt] })),
    ).toBeNull();
  });

  it('detects draggable image/file types without triggering on plain text drags', () => {
    expect(mayCarryImage(fakeDataTransfer({ types: ['Files'] }))).toBe(true);
    expect(mayCarryImage(fakeDataTransfer({ types: ['text/uri-list'] }))).toBe(
      true,
    );
    expect(mayCarryImage(fakeDataTransfer({ types: ['text/plain'] }))).toBe(
      false,
    );
  });

  it('resolves direct image files and data:image URLs from HTML drops', async () => {
    const direct = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });
    expect(
      await resolveImageFromDataTransfer(
        fakeDataTransfer({ files: [direct] }),
      ),
    ).toBe(direct);

    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8J8AAAAASUVORK5CYII=';
    const resolved = await resolveImageFromDataTransfer(
      fakeDataTransfer({
        types: ['text/html'],
        data: { 'text/html': `<img src="${tinyPngDataUrl}" alt="dish">` },
      }),
    );
    expect(resolved).toBeInstanceOf(File);
    expect(resolved?.type).toBe('image/png');
    expect((resolved?.size ?? 0) > 0).toBe(true);
  });

  it('reads an image File from navigator.clipboard.read()', async () => {
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], {
      type: 'image/png',
    });
    vi.stubGlobal('navigator', {
      clipboard: {
        read: vi.fn(async () => [
          {
            types: ['text/plain', 'image/png'],
            getType: async () => blob,
          },
        ]),
      },
    });

    const result = await readImageFromClipboard();
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.file.type).toBe('image/png');
      expect(result.file.name).toBe('pasted-photo.png');
    }

    vi.unstubAllGlobals();
  });
});
