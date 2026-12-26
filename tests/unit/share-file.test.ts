// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shareOrDownloadFile } from '$lib/pwa/share-file';

const originalShare = Object.getOwnPropertyDescriptor(navigator, 'share');
const originalCanShare = Object.getOwnPropertyDescriptor(navigator, 'canShare');

function restoreNavigatorShare(): void {
  if (originalShare) {
    Object.defineProperty(navigator, 'share', originalShare);
  } else {
    Reflect.deleteProperty(navigator, 'share');
  }
  if (originalCanShare) {
    Object.defineProperty(navigator, 'canShare', originalCanShare);
  } else {
    Reflect.deleteProperty(navigator, 'canShare');
  }
}

afterEach(() => {
  restoreNavigatorShare();
  vi.restoreAllMocks();
});

describe('shareOrDownloadFile', () => {
  it('falls back to text/plain when application/json is rejected by canShare', async () => {
    const shareMock = vi.fn(async () => {});
    const canShareMock = vi.fn(
      (data: ShareData) => data.files?.[0]?.type === 'text/plain',
    );
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: shareMock,
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: canShareMock,
    });

    const outcome = await shareOrDownloadFile('{"ok":true}', 'test.recipebook');
    expect(outcome).toBe('shared');
    const payload = (shareMock.mock.calls[0] as unknown as [ShareData])[0];
    expect(Object.keys(payload)).toEqual(['files']);
    expect(payload.files?.[0].type).toBe('text/plain');
    expect(payload.files?.[0].name).toBe('test.recipebook');
  });

  it('recovers if canShare throws on a MIME type and falls back to anchor download on non-AbortError share failure', async () => {
    const canShareMock = vi.fn((data: ShareData) => {
      if (data.files?.[0]?.type === 'application/json') {
        throw new TypeError('unsupported mime');
      }
      return true;
    });
    const shareMock = vi.fn(async () => {
      throw new DOMException('Not allowed', 'NotAllowedError');
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: shareMock,
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: canShareMock,
    });

    const createObjectURLSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:fallback');
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const outcome = await shareOrDownloadFile('{"ok":true}', 'test.recipebook');
    expect(outcome).toBe('downloaded');
    expect(shareMock).toHaveBeenCalledTimes(1);
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });
});
