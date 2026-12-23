/**
 * PBKDF2 -> HKDF room/key derivation and DTLS-fingerprint-bound HMAC proofs.
 * Uses app-specific salt so rooms are cryptographically isolated on the shared Metered project.
 */

const SALT = new TextEncoder().encode('recipes-sync-v1');
const ITERATIONS = 600000;

export interface Secret {
  room: string;
  key: CryptoKey;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function expand(label: string): HkdfParams {
  return {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: new Uint8Array(),
    info: new TextEncoder().encode(label),
  };
}

export async function derive(code: string, realm: string): Promise<Secret> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(code),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const master = await crypto.subtle.importKey(
    'raw',
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: SALT, iterations: ITERATIONS },
      material,
      256,
    ),
    'HKDF',
    false,
    ['deriveBits', 'deriveKey'],
  );

  const roomBits = new Uint8Array(
    await crypto.subtle.deriveBits(expand(`${realm}room`), master, 160),
  );
  const key = await crypto.subtle.deriveKey(
    expand(`${realm}proof`),
    master,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign', 'verify'],
  );

  return { room: bytesToHex(roomBits), key };
}

function fingerprint(description: RTCSessionDescription | null): string {
  const matches = description?.sdp.match(/^a=fingerprint:.+$/gm) ?? [];
  if (matches.length !== 1) {
    throw new Error('Ambiguous or missing DTLS fingerprint');
  }
  return matches[0];
}

function bound(
  own: RTCSessionDescription | null,
  other: RTCSessionDescription | null,
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${fingerprint(own)}|${fingerprint(other)}`);
}

export async function prove(
  key: CryptoKey,
  pc: RTCPeerConnection,
): Promise<string> {
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    bound(pc.localDescription, pc.remoteDescription),
  );
  return bytesToBase64(new Uint8Array(signature));
}

export async function check(
  key: CryptoKey,
  pc: RTCPeerConnection,
  proof: string,
): Promise<boolean> {
  try {
    return await crypto.subtle.verify(
      'HMAC',
      key,
      base64ToBytes(proof),
      bound(pc.remoteDescription, pc.localDescription),
    );
  } catch {
    return false;
  }
}
