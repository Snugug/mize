/**
 * Single-use Crockford Base32 room codes for P2P sync pairing.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function generateCode(): string {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(8)),
    (byte) => ALPHABET[byte % ALPHABET.length],
  ).join('');
}

export function normalizeCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/[^0-9A-Z]/g, '');
}

export function formatCode(code: string): string {
  const norm = normalizeCode(code);
  return norm.length > 4 ? `${norm.slice(0, 4)}-${norm.slice(4)}` : norm;
}
