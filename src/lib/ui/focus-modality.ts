/**
 * Tracks whether the most recent user interaction used keyboard or pointer/touch
 * input, and suppresses unwanted visual focus rings on non-text controls when a
 * native modal <dialog> programmatically shifts or restores focus after a pointer
 * or touch interaction (covering WebKit bug 247416 and Chromium keyboard-history
 * carryover on touch taps).
 */

const POINTER_FOCUS_ATTR = 'data-pointer-focus';

const MODIFIER_KEYS = new Set([
  'Alt',
  'AltGraph',
  'CapsLock',
  'Control',
  'Dead',
  'Fn',
  'Meta',
  'NumLock',
  'OS',
  'ScrollLock',
  'Shift',
]);

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

let initialized = false;
let keyboardModality = false;
let suppressedEl: HTMLElement | null = null;
let removeBlurListener: (() => void) | null = null;

function isTextEntryElement(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

export function clearSuppressedPointerFocus(): void {
  if (removeBlurListener) {
    removeBlurListener();
    removeBlurListener = null;
  }
  if (suppressedEl) {
    suppressedEl.removeAttribute(POINTER_FOCUS_ATTR);
    suppressedEl = null;
  }
}

function onPointerInput(): void {
  keyboardModality = false;
}

function onKeyDown(event: KeyboardEvent): void {
  if (MODIFIER_KEYS.has(event.key)) return;
  if ((event.ctrlKey || event.metaKey || event.altKey) && event.key !== 'Tab') {
    return;
  }
  keyboardModality = true;
  clearSuppressedPointerFocus();
}

export function initFocusModality(): void {
  if (initialized || typeof document === 'undefined') return;
  initialized = true;
  document.addEventListener('pointerdown', onPointerInput, {
    capture: true,
    passive: true,
  });
  document.addEventListener('touchstart', onPointerInput, {
    capture: true,
    passive: true,
  });
  document.addEventListener('keydown', onKeyDown, { capture: true });
}

export function isKeyboardModality(): boolean {
  return keyboardModality;
}

export function suppressPointerFocusIfNeeded(
  el: Element | null = typeof document !== 'undefined'
    ? document.activeElement
    : null,
): void {
  clearSuppressedPointerFocus();
  if (keyboardModality) return;
  if (!(el instanceof HTMLElement) || el === document.body) return;
  if (isTextEntryElement(el)) return;

  el.setAttribute(POINTER_FOCUS_ATTR, '');
  suppressedEl = el;
  const handleBlur = (): void => clearSuppressedPointerFocus();
  el.addEventListener('blur', handleBlur, { once: true });
  removeBlurListener = () => el.removeEventListener('blur', handleBlur);
}

export function showModalDialog(dialog: HTMLDialogElement): void {
  initFocusModality();
  dialog.showModal();
  suppressPointerFocusIfNeeded(document.activeElement);
}

export function closeModalDialog(dialog: HTMLDialogElement): void {
  initFocusModality();
  dialog.close();
  suppressPointerFocusIfNeeded(document.activeElement);
}

export function syncDialogCloseFocus(): void {
  initFocusModality();
  suppressPointerFocusIfNeeded(document.activeElement);
}

/**
 * Test-only reset helper for unit tests.
 */
export function _resetFocusModalityForTests(): void {
  clearSuppressedPointerFocus();
  keyboardModality = false;
  if (initialized && typeof document !== 'undefined') {
    document.removeEventListener('pointerdown', onPointerInput, {
      capture: true,
    });
    document.removeEventListener('touchstart', onPointerInput, {
      capture: true,
    });
    document.removeEventListener('keydown', onKeyDown, { capture: true });
    initialized = false;
  }
}
