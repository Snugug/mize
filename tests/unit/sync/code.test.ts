import { describe, expect, it } from 'vitest';
import { formatCode, generateCode, normalizeCode } from '$lib/sync/code';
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

  it('renders a valid inline SVG QR code for deep-link pairing', () => {
    const svg = renderQrSvg('https://example.com/#/sync/AB10112Z');
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
    expect(svg).toContain('</svg>');
  });
});
