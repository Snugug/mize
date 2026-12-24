import { describe, expect, it } from 'vitest';
import {
  formatCode,
  formatCodeInput,
  generateCode,
  normalizeCode,
} from '$lib/sync/code';
import { renderQrSvg } from '$lib/sync/qr';

describe('Crockford Base32 room codes and QR SVG', () => {
  it('generates 8-character Crockford codes without ambiguous letters', () => {
    for (let i = 0; i < 20; i++) {
      const code = generateCode();
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    }
  });

  it('normalizes lowercase, separators, and ambiguous characters', () => {
    expect(normalizeCode('ab1o-il2z')).toBe('AB10112Z');
    expect(formatCode('AB10112Z')).toBe('AB10-112Z');
  });

  it('auto-inserts the dash while typing, handles pastes, and allows clean backspacing', () => {
    expect(formatCodeInput('ab1', 3, false)).toEqual({ value: 'AB1', caret: 3 });
    expect(formatCodeInput('ab12', 4, false)).toEqual({ value: 'AB12-', caret: 5 });
    expect(formatCodeInput('AB12--', 6, false)).toEqual({ value: 'AB12-', caret: 5 });
    expect(formatCodeInput('AB12-3', 6, false)).toEqual({ value: 'AB12-3', caret: 6 });
    expect(formatCodeInput('ab123456', 8, false)).toEqual({
      value: 'AB12-3456',
      caret: 9,
    });
    expect(formatCodeInput('AB12-', 5, true)).toEqual({ value: 'AB12', caret: 4 });
    expect(formatCodeInput('ABX12-3456', 3, false)).toEqual({
      value: 'ABX1-2345',
      caret: 3,
    });
  });

  it('renders a valid inline SVG QR code for deep-link pairing', () => {
    const svg = renderQrSvg('https://example.com/sync/AB10112Z');
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
    expect(svg).toContain('</svg>');
  });
});
