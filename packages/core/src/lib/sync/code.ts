/**
 * Single-use Crockford Base32 room codes for P2P sync pairing.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const SYNC_CODE_LENGTH = 8;
const CROCKFORD_CODE_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/;

export function generateCode(): string {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(SYNC_CODE_LENGTH)),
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

export function isValidSyncCode(code: string): boolean {
  const normalized = normalizeCode(code);
  return (
    normalized.length === SYNC_CODE_LENGTH && CROCKFORD_CODE_RE.test(normalized)
  );
}

export function formatCode(code: string): string {
  const norm = normalizeCode(code);
  return norm.length > 4 ? `${norm.slice(0, 4)}-${norm.slice(4)}` : norm;
}

/**
 * Live-format a pairing code input as XXXX-XXXX with automatic dash insertion
 * while preserving caret position across insertions, pastes, and backspaces.
 */
export function formatCodeInput(
  raw: string,
  selectionStart: number | null,
  isDeleting = false,
): { value: string; caret: number } {
  const clean = raw
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 8);

  const rawCursor = selectionStart ?? raw.length;
  const alnumBeforeCursor = Math.min(
    clean.length,
    raw.slice(0, rawCursor).replace(/[^0-9A-Za-z]/g, '').length,
  );

  let value: string;
  if (clean.length > 4) {
    value = `${clean.slice(0, 4)}-${clean.slice(4)}`;
  } else if (clean.length === 4 && !isDeleting) {
    value = `${clean}-`;
  } else {
    value = clean;
  }

  const caret =
    alnumBeforeCursor > 4 || (alnumBeforeCursor === 4 && value.length > 4)
      ? alnumBeforeCursor + 1
      : alnumBeforeCursor;

  return { value, caret };
}
