import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  _resetFocusModalityForTests,
  closeModalDialog,
  initFocusModality,
  isKeyboardModality,
  showModalDialog,
} from '$lib/ui/focus-modality';

class FakeHTMLElement {
  tagName: string;
  isContentEditable = false;
  private attrs = new Map<string, string>();
  private listeners = new Map<string, Set<EventListener>>();

  constructor(tagName = 'BUTTON') {
    this.tagName = tagName;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  addEventListener(
    type: string,
    fn: EventListener,
    opts?: { once?: boolean },
  ): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    if (opts?.once) {
      const wrapped: EventListener = (e) => {
        set.delete(wrapped);
        fn(e);
      };
      set.add(wrapped);
    } else {
      set.add(fn);
    }
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: EventListener): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      fn(event as unknown as Event);
    }
  }
}

class FakeHTMLInputElement extends FakeHTMLElement {
  constructor(type = 'text') {
    super('INPUT');
    this.setAttribute('type', type);
  }
}

class FakeHTMLTextAreaElement extends FakeHTMLElement {
  constructor() {
    super('TEXTAREA');
  }
}

function setupFakeDom() {
  const docListeners = new Map<string, Set<EventListener>>();
  const body = new FakeHTMLElement('BODY');
  const fakeDoc = {
    body,
    activeElement: body as unknown as Element,
    addEventListener(type: string, fn: EventListener) {
      const set = docListeners.get(type) ?? new Set<EventListener>();
      set.add(fn);
      docListeners.set(type, set);
    },
    removeEventListener(type: string, fn: EventListener) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type: string, event: Record<string, unknown> = {}) {
      for (const fn of [...(docListeners.get(type) ?? [])]) {
        fn(event as unknown as Event);
      }
    },
  };

  vi.stubGlobal('HTMLElement', FakeHTMLElement);
  vi.stubGlobal('HTMLInputElement', FakeHTMLInputElement);
  vi.stubGlobal('HTMLTextAreaElement', FakeHTMLTextAreaElement);
  vi.stubGlobal('document', fakeDoc);
  return fakeDoc;
}

afterEach(() => {
  _resetFocusModalityForTests();
  vi.unstubAllGlobals();
});

describe('focus-modality', () => {
  it('suppresses pointer focus ring on modal open for buttons and clears on blur or keydown', () => {
    const doc = setupFakeDom();
    const closeBtn = new FakeHTMLElement('BUTTON');
    const dialog = {
      showModal: () => {
        doc.activeElement = closeBtn as unknown as Element;
      },
      close: () => {
        doc.activeElement = doc.body as unknown as Element;
      },
    } as unknown as HTMLDialogElement;

    initFocusModality();
    expect(isKeyboardModality()).toBe(false);

    showModalDialog(dialog);
    expect(closeBtn.hasAttribute('data-pointer-focus')).toBe(true);

    // Modifier keys alone do not switch modality or clear suppression
    doc.dispatch('keydown', { key: 'Shift' });
    expect(isKeyboardModality()).toBe(false);
    expect(closeBtn.hasAttribute('data-pointer-focus')).toBe(true);

    // Navigation key switches to keyboard modality and clears suppression immediately
    doc.dispatch('keydown', { key: 'Tab' });
    expect(isKeyboardModality()).toBe(true);
    expect(closeBtn.hasAttribute('data-pointer-focus')).toBe(false);

    // Pointer event switches back to pointer modality; blur also clears suppression
    doc.dispatch('pointerdown');
    expect(isKeyboardModality()).toBe(false);
    showModalDialog(dialog);
    expect(closeBtn.hasAttribute('data-pointer-focus')).toBe(true);
    closeBtn.dispatch('blur');
    expect(closeBtn.hasAttribute('data-pointer-focus')).toBe(false);
  });

  it('preserves focus ring on keyboard open and on text inputs opened via pointer', () => {
    const doc = setupFakeDom();
    const closeBtn = new FakeHTMLElement('BUTTON');
    const textInput = new FakeHTMLInputElement('text');
    const textArea = new FakeHTMLTextAreaElement();

    initFocusModality();
    doc.dispatch('keydown', { key: 'Enter' });
    expect(isKeyboardModality()).toBe(true);

    showModalDialog({
      showModal: () => {
        doc.activeElement = closeBtn as unknown as Element;
      },
    } as unknown as HTMLDialogElement);
    expect(closeBtn.hasAttribute('data-pointer-focus')).toBe(false);

    // Switch back to pointer, open dialog focusing text input / textarea
    doc.dispatch('touchstart');
    expect(isKeyboardModality()).toBe(false);

    showModalDialog({
      showModal: () => {
        doc.activeElement = textInput as unknown as Element;
      },
    } as unknown as HTMLDialogElement);
    expect(textInput.hasAttribute('data-pointer-focus')).toBe(false);

    showModalDialog({
      showModal: () => {
        doc.activeElement = textArea as unknown as Element;
      },
    } as unknown as HTMLDialogElement);
    expect(textArea.hasAttribute('data-pointer-focus')).toBe(false);
  });

  it('suppresses pointer focus on trigger restore when closing by pointer, but keeps ring on keyboard close', () => {
    const doc = setupFakeDom();
    const triggerBtn = new FakeHTMLElement('BUTTON');
    const dialog = {
      close: () => {
        doc.activeElement = triggerBtn as unknown as Element;
      },
    } as unknown as HTMLDialogElement;

    initFocusModality();
    doc.dispatch('pointerdown');
    closeModalDialog(dialog);
    expect(triggerBtn.hasAttribute('data-pointer-focus')).toBe(true);

    doc.dispatch('keydown', { key: 'Escape' });
    expect(triggerBtn.hasAttribute('data-pointer-focus')).toBe(false);
    closeModalDialog(dialog);
    expect(triggerBtn.hasAttribute('data-pointer-focus')).toBe(false);
  });
});
