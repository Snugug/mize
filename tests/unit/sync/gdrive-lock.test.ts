// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withDriveSyncLock } from '$lib/sync/gdrive-lock';

describe('gdrive-lock', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, 'locks', {
      value: undefined,
      configurable: true,
    });
  });

  it('serializes and skips busy ifAvailable calls via fallback in-tab mutex', async () => {
    Object.defineProperty(navigator, 'locks', {
      value: undefined,
      configurable: true,
    });

    let releaseFirst!: () => void;
    const order: string[] = [];

    const first = withDriveSyncLock(false, async () => {
      order.push('first:start');
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      order.push('first:end');
      return 1;
    });

    // Same-turn ifAvailable must skip immediately without queueing
    const skipped = await withDriveSyncLock(true, async () => {
      order.push('skipped');
      return 2;
    });
    expect(skipped).toEqual({ ran: false });

    // Queued waiter runs only after first releases
    const queued = withDriveSyncLock(false, async () => {
      order.push('queued');
      return 3;
    });

    releaseFirst();
    expect(await first).toEqual({ ran: true, value: 1 });
    expect(await queued).toEqual({ ran: true, value: 3 });
    expect(order).toEqual(['first:start', 'first:end', 'queued']);
  });

  it('delegates to navigator.locks when available', async () => {
    const request = vi.fn(
      async (
        _name: string,
        opts: { ifAvailable?: boolean },
        cb: (lock: object | null) => Promise<void>,
      ) => {
        await cb(opts.ifAvailable ? null : { name: 'mize-gdrive-sync' });
      },
    );
    Object.defineProperty(navigator, 'locks', {
      value: { request },
      configurable: true,
    });

    expect(await withDriveSyncLock(true, async () => 'no')).toEqual({ ran: false });
    expect(await withDriveSyncLock(false, async () => 'yes')).toEqual({
      ran: true,
      value: 'yes',
    });
    expect(request).toHaveBeenCalledTimes(2);
  });
});
