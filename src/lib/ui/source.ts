/**
 * Format recipe source strings for display: URLs keep their full `href`
 * while displaying only up to TLD+2 (stripping leading `www.`).
 */

const TWO_PART_SLDS = new Set([
  'ac',
  'co',
  'com',
  'edu',
  'gov',
  'net',
  'org',
]);

export interface FormattedSource {
  href?: string;
  label: string;
}

export function formatUrlHost(url: URL): string {
  const host = url.hostname.replace(/^www\./i, '');
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 3) return host;

  const last = parts[parts.length - 1].toLowerCase();
  const secondLast = parts[parts.length - 2].toLowerCase();
  const isTwoPartPublicSuffix = last.length === 2 && TWO_PART_SLDS.has(secondLast);
  const keep = isTwoPartPublicSuffix ? 4 : 3;
  return parts.slice(-keep).join('.');
}

export function formatSourceDisplay(raw: string): FormattedSource {
  const trimmed = raw.trim();
  if (!trimmed) return { label: '' };

  if (/^https?:\/\//i.test(trimmed) && URL.canParse(trimmed)) {
    const url = new URL(trimmed);
    return {
      href: trimmed,
      label: formatUrlHost(url),
    };
  }

  return { label: trimmed };
}
