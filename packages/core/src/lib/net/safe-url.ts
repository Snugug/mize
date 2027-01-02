/**
 * Shared SSRF guard enforcing public `http:`/`https:` URLs and blocking
 * loopback, RFC 1918 private networks, CGNAT, link-local/metadata, IPv6 ULA,
 * IPv4-mapped IPv6, multicast, alternate IPv4 encodings (octal/hex/integer),
 * `localhost` / `*.localhost`, and `.local` hosts.
 */

const BLOCKED_EXACT_HOSTS = new Set(['localhost', 'local']);

function parseIpv4Part(part: string): number | null {
  if (!part) return null;
  if (/^0x[0-9a-f]+$/i.test(part)) {
    const val = Number.parseInt(part.slice(2), 16);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  if (/^0[0-7]+$/.test(part)) {
    const val = Number.parseInt(part, 8);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  if (/^\d+$/.test(part)) {
    const val = Number.parseInt(part, 10);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  return null;
}

/**
 * Parses standard dotted-quad, shorthand (e.g. `127.1`), octal (`0177.0.0.1`),
 * hex (`0x7f000001`), and single-integer (`2130706433`) IPv4 literals.
 */
function parseIpv4Octets(
  host: string,
): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length === 0 || parts.length > 4) return null;

  const nums: number[] = [];
  for (const part of parts) {
    const n = parseIpv4Part(part);
    if (n === null) return null;
    nums.push(n);
  }

  let ip: number;
  if (nums.length === 1) {
    if (nums[0] > 0xffffffff) return null;
    ip = nums[0];
  } else if (nums.length === 2) {
    if (nums[0] > 0xff || nums[1] > 0xffffff) return null;
    ip = nums[0] * 0x1000000 + nums[1];
  } else if (nums.length === 3) {
    if (nums[0] > 0xff || nums[1] > 0xff || nums[2] > 0xffff) return null;
    ip = nums[0] * 0x1000000 + nums[1] * 0x10000 + nums[2];
  } else {
    if (nums.some((n) => n > 0xff)) return null;
    return [nums[0], nums[1], nums[2], nums[3]];
  }

  return [
    (ip >>> 24) & 0xff,
    (ip >>> 16) & 0xff,
    (ip >>> 8) & 0xff,
    ip & 0xff,
  ];
}

function isBlockedIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function parseIpv6Hextets(raw: string): number[] | null {
  // Strip zone index if present (e.g. fe80::1%eth0)
  const noZone = raw.split('%')[0];
  if (!noZone) return null;

  let body = noZone;
  let embeddedV4: [number, number] | null = null;
  const lastColon = body.lastIndexOf(':');
  if (lastColon !== -1 && body.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4Octets(body.slice(lastColon + 1));
    if (!v4) return null;
    embeddedV4 = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    body = body.slice(0, lastColon);
    if (body.endsWith(':')) {
      body += '0';
    }
  }

  const targetCount = embeddedV4 ? 6 : 8;
  const halves = body.split('::');
  if (halves.length > 2) return null;

  const parseHalf = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(':');
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/i.test(p)) return null;
      out.push(Number.parseInt(p, 16));
    }
    return out;
  };

  const left = parseHalf(halves[0]);
  if (!left) return null;

  let hextets: number[];
  if (halves.length === 2) {
    const right = parseHalf(halves[1]);
    if (!right) return null;
    const missing = targetCount - (left.length + right.length);
    if (missing < 1) return null;
    hextets = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== targetCount) return null;
    hextets = left;
  }

  if (embeddedV4) {
    hextets.push(embeddedV4[0], embeddedV4[1]);
  }
  return hextets.length === 8 ? hextets : null;
}

function isBlockedIpv6(raw: string): boolean {
  const h = parseIpv6Hextets(raw);
  if (!h) return true; // Fail closed on unparseable IPv6 literal

  const allZeroPrefix =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;

  // :: (unspecified) and ::1 (loopback) and IPv4-compatible ::/96
  if (allZeroPrefix && h[5] === 0) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (allZeroPrefix && h[5] === 0xffff) {
    return true;
  }

  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (
    h[0] === 0x0064 &&
    h[1] === 0xff9b &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0 &&
    h[5] === 0
  ) {
    return isBlockedIpv4([
      (h[6] >>> 8) & 0xff,
      h[6] & 0xff,
      (h[7] >>> 8) & 0xff,
      h[7] & 0xff,
    ]);
  }

  // fc00::/7 (Unique Local Addresses)
  if ((h[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-Local) and fec0::/10 (deprecated site-local)
  if ((h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (Multicast)
  if ((h[0] & 0xff00) === 0xff00) return true;

  return false;
}

function extractRawAuthorityHost(rawUrl: string): string | null {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(rawUrl);
  if (!match) return null;
  let authority = match[1];
  const atIdx = authority.lastIndexOf('@');
  if (atIdx !== -1) {
    authority = authority.slice(atIdx + 1);
  }
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    return closeIdx === -1 ? null : authority.slice(0, closeIdx + 1);
  }
  const colonIdx = authority.indexOf(':');
  return colonIdx === -1 ? authority : authority.slice(0, colonIdx);
}

/**
 * Parses and validates that `rawUrl` is a safe, public `http:` or `https:` URL.
 * Returns the normalized `URL` when safe, or `null` when invalid or targeting a
 * loopback, private, link-local, ULA, CGNAT, multicast, or local hostname.
 */
export function parseSafePublicHttpUrl(rawUrl: string): URL | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const rawAuthorityHost = extractRawAuthorityHost(trimmed);
  if (rawAuthorityHost) {
    const rawClean = rawAuthorityHost.toLowerCase().replace(/\.+$/, '');
    if (rawClean.startsWith('[') && rawClean.endsWith(']')) {
      if (isBlockedIpv6(rawClean.slice(1, -1))) return null;
    } else {
      const rawIpv4 = parseIpv4Octets(rawClean);
      if (rawIpv4 && isBlockedIpv4(rawIpv4)) return null;
    }
  }

  const rawHostname = parsed.hostname.toLowerCase();
  if (!rawHostname) return null;

  if (rawHostname.startsWith('[') && rawHostname.endsWith(']')) {
    return isBlockedIpv6(rawHostname.slice(1, -1)) ? null : parsed;
  }
  if (rawHostname.includes(':')) {
    return isBlockedIpv6(rawHostname) ? null : parsed;
  }

  const host = rawHostname.replace(/\.+$/, '');
  if (!host) return null;

  if (
    BLOCKED_EXACT_HOSTS.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  ) {
    return null;
  }

  const ipv4 = parseIpv4Octets(host);
  if (ipv4) {
    return isBlockedIpv4(ipv4) ? null : parsed;
  }

  // Reject single-label intranet hostnames without a public TLD dot
  if (!host.includes('.')) {
    return null;
  }

  return parsed;
}

/**
 * Returns `true` iff `rawUrl` is a valid public `http:` or `https:` URL
 * safe to fetch from native or extension contexts.
 */
export function isSafePublicHttpUrl(rawUrl: string): boolean {
  return parseSafePublicHttpUrl(rawUrl) !== null;
}
