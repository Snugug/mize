import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyUpdate,
  dismissUpdate,
  initServiceWorker,
  swState,
} from '$lib/pwa/sw.svelte';

const originalSwDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  'serviceWorker',
);

beforeEach(() => {
  swState.needRefresh = false;
  swState.offlineReady = false;
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalSwDescriptor) {
    Object.defineProperty(navigator, 'serviceWorker', originalSwDescriptor);
  }
  vi.restoreAllMocks();
});

describe('service worker prompt-mode controller', () => {
  it('surfaces waiting worker, supports dismiss, posts SKIP_WAITING on apply, and checks update on visibility resume', async () => {
    const waiting = {
      postMessage: vi.fn(),
    } as unknown as ServiceWorker;

    const update = vi.fn().mockResolvedValue(undefined);
    const regListeners = new Map<string, Set<EventListener>>();
    const swListeners = new Map<string, Set<EventListener>>();
    const docListeners = new Map<string, Set<EventListener>>();

    const reg = {
      waiting,
      installing: null as ServiceWorker | null,
      update,
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!regListeners.has(type)) regListeners.set(type, new Set());
        regListeners.get(type)!.add(cb);
      }),
    } as unknown as ServiceWorkerRegistration;

    const fakeDoc = {
      visibilityState: 'visible',
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        docListeners.get(type)?.delete(cb);
      }),
    };

    vi.stubGlobal('window', { location: { reload: vi.fn() } });
    vi.stubGlobal('document', fakeDoc);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: {} as ServiceWorker,
        register: vi.fn().mockResolvedValue(reg),
        addEventListener: vi.fn((type: string, cb: EventListener) => {
          if (!swListeners.has(type)) swListeners.set(type, new Set());
          swListeners.get(type)!.add(cb);
        }),
        removeEventListener: vi.fn((type: string, cb: EventListener) => {
          swListeners.get(type)?.delete(cb);
        }),
      },
    });

    const cleanup = initServiceWorker();
    await Promise.resolve();
    await Promise.resolve();

    expect(swState.needRefresh).toBe(true);

    // Dismissing hides the prompt for this waiting worker
    dismissUpdate();
    expect(swState.needRefresh).toBe(false);

    // Visibility resume triggers registration.update()
    for (const cb of docListeners.get('visibilitychange') ?? []) {
      cb(new Event('visibilitychange'));
    }
    expect(update).toHaveBeenCalledOnce();

    // A new installing worker arriving later re-opens the prompt
    const nextWorkerListeners = new Map<string, Set<EventListener>>();
    const nextWorker = {
      state: 'installing',
      postMessage: vi.fn(),
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!nextWorkerListeners.has(type)) nextWorkerListeners.set(type, new Set());
        nextWorkerListeners.get(type)!.add(cb);
      }),
    } as unknown as ServiceWorker;
    (reg as unknown as { installing: ServiceWorker; waiting: ServiceWorker }).installing =
      nextWorker;
    (reg as unknown as { waiting: ServiceWorker }).waiting = nextWorker;

    for (const cb of regListeners.get('updatefound') ?? []) {
      cb(new Event('updatefound'));
    }
    (nextWorker as unknown as { state: string }).state = 'installed';
    for (const cb of nextWorkerListeners.get('statechange') ?? []) {
      cb(new Event('statechange'));
    }
    expect(swState.needRefresh).toBe(true);

    // Applying update posts SKIP_WAITING to the waiting worker
    await applyUpdate();
    expect(swState.needRefresh).toBe(false);
    expect(nextWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });

    cleanup();
  });

  it('reloads once when an uncontrolled page activates a waiting worker without controllerchange', async () => {
    const waitingListeners = new Map<string, Set<EventListener>>();
    const waiting = {
      state: 'installed',
      postMessage: vi.fn(),
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!waitingListeners.has(type)) waitingListeners.set(type, new Set());
        waitingListeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        waitingListeners.get(type)?.delete(cb);
      }),
    } as unknown as ServiceWorker;

    const reg = {
      waiting,
      installing: null,
      update: vi.fn().mockResolvedValue(undefined),
      addEventListener: vi.fn(),
    } as unknown as ServiceWorkerRegistration;

    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        register: vi.fn().mockResolvedValue(reg),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });

    const cleanup = initServiceWorker();
    await Promise.resolve();
    await Promise.resolve();

    expect(swState.needRefresh).toBe(true);
    await applyUpdate();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();

    (waiting as unknown as { state: string }).state = 'activated';
    for (const cb of waitingListeners.get('statechange') ?? []) {
      cb(new Event('statechange'));
    }
    expect(reload).toHaveBeenCalledOnce();

    cleanup();
  });
});
