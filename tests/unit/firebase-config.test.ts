import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface HeaderEntry {
  key: string;
  value: string;
}

interface HostingRule {
  source?: string;
  regex?: string;
  headers?: HeaderEntry[];
  destination?: string;
}

interface FirebaseConfig {
  hosting?: {
    public?: string;
    cleanUrls?: boolean;
    trailingSlash?: boolean;
    rewrites?: HostingRule[];
    redirects?: HostingRule[];
    headers?: HostingRule[];
  };
}

// Constructs accepted by JS/PCRE regexes that Firebase Hosting's RE2 engine rejects
const UNSUPPORTED_RE2_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'lookahead/lookbehind', pattern: /(?<!\\)\(\?(?:[=!]|<[=!])/ },
  { label: 'atomic group', pattern: /(?<!\\)\(\?>/ },
  { label: 'conditional/recursive group', pattern: /(?<!\\)\(\?(?:\(|R\))/ },
  { label: 'numbered backreference', pattern: /(?<!\\)\\[1-9]/ },
  { label: 'named backreference', pattern: /(?<!\\)\\k</ },
];

const configPath = path.resolve('firebase.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseConfig;

describe('firebase.json hosting configuration', () => {
  it('defines hosting rules with valid RE2-compatible matchers', () => {
    const hosting = config.hosting;
    expect(hosting).toBeDefined();
    expect(hosting?.public).toBe('dist');

    const ruleGroups: Array<[string, HostingRule[]]> = [
      ['headers', hosting?.headers ?? []],
      ['rewrites', hosting?.rewrites ?? []],
      ['redirects', hosting?.redirects ?? []],
    ];

    for (const [groupName, rules] of ruleGroups) {
      for (const rule of rules) {
        const hasSource = typeof rule.source === 'string' && rule.source.length > 0;
        const hasRegex = typeof rule.regex === 'string' && rule.regex.length > 0;

        expect(
          hasSource !== hasRegex,
          `${groupName} rule must specify exactly one of "source" or "regex"`,
        ).toBe(true);

        if (hasSource) {
          expect(
            rule.source,
            `${groupName} glob "${rule.source}" must not use unsupported negative extglob !(...)`,
          ).not.toMatch(/!\(/);
        }

        if (hasRegex && rule.regex) {
          expect(() => new RegExp(rule.regex!)).not.toThrow();
          for (const { label, pattern } of UNSUPPORTED_RE2_PATTERNS) {
            expect(
              rule.regex,
              `${groupName} regex "${rule.regex}" uses unsupported RE2 syntax (${label})`,
            ).not.toMatch(pattern);
          }
        }
      }
    }
  });

  it('applies Cross-Origin-Opener-Policy across all routes including SPA entrypoints', () => {
    const headers = config.hosting?.headers ?? [];
    const coopRule = headers.find((rule) =>
      rule.headers?.some(
        (h) =>
          h.key === 'Cross-Origin-Opener-Policy' &&
          h.value === 'same-origin-allow-popups',
      ),
    );

    expect(coopRule).toBeDefined();
    expect(coopRule?.source).toBe('**');
    expect(coopRule?.regex).toBeUndefined();
  });

  it('preserves cache-control headers for service worker, manifest, and immutable assets', () => {
    const headers = config.hosting?.headers ?? [];

    const noCacheRule = headers.find(
      (rule) => rule.source === '/@(sw.js|manifest.webmanifest)',
    );
    expect(noCacheRule?.headers).toContainEqual({
      key: 'Cache-Control',
      value: 'no-cache',
    });

    for (const source of ['/assets/**', '/splash/**']) {
      const immutableRule = headers.find((rule) => rule.source === source);
      expect(immutableRule?.headers).toContainEqual({
        key: 'Cache-Control',
        value: 'public, max-age=31536000, immutable',
      });
    }
  });

  it('serves /about and /privacy as static HTML pages ahead of the SPA catch-all rewrite', () => {
    const hosting = config.hosting;
    expect(hosting?.cleanUrls).toBe(true);
    expect(hosting?.trailingSlash).toBe(false);

    const rewrites = hosting?.rewrites ?? [];
    const aboutIdx = rewrites.findIndex(
      (r) => r.source === '/about' && r.destination === '/about.html',
    );
    const privacyIdx = rewrites.findIndex(
      (r) => r.source === '/privacy' && r.destination === '/privacy.html',
    );
    const spaIdx = rewrites.findIndex(
      (r) => r.source === '**' && r.destination === '/index.html',
    );

    expect(aboutIdx).toBeGreaterThanOrEqual(0);
    expect(privacyIdx).toBeGreaterThanOrEqual(0);
    expect(spaIdx).toBeGreaterThan(aboutIdx);
    expect(spaIdx).toBeGreaterThan(privacyIdx);
  });
});

describe('SEO metadata and static text pages', () => {
  const pages = [
    { file: 'apps/web/index.html', canonical: 'https://mize.place/', isStatic: false },
    { file: 'apps/web/about.html', canonical: 'https://mize.place/about', isStatic: true },
    { file: 'apps/web/privacy.html', canonical: 'https://mize.place/privacy', isStatic: true },
  ] as const;

  it('includes canonical, Open Graph, Twitter, and valid JSON-LD on every HTML entry with no executable JS on static pages', () => {
    for (const entry of pages) {
      const html = fs.readFileSync(path.resolve(entry.file), 'utf8');
      expect(html).toContain(`<link rel="canonical" href="${entry.canonical}" />`);
      expect(html).toContain('<meta name="robots" content="index, follow" />');
      expect(html).toContain(`property="og:url" content="${entry.canonical}"`);
      expect(html).toContain('https://mize.place/og-image.png');
      expect(html).not.toContain('mize-en-place.web.app');

      const ldMatches = [
        ...html.matchAll(
          /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi,
        ),
      ];
      expect(ldMatches.length).toBeGreaterThanOrEqual(1);
      for (const m of ldMatches) {
        const parsed = JSON.parse(m[1]) as Record<string, unknown>;
        expect(parsed['@context']).toBe('https://schema.org');
      }

      if (entry.isStatic) {
        const execScripts = [
          ...html.matchAll(/<script(?![^>]*type="application\/ld\+json")[^>]*>/gi),
        ];
        expect(execScripts).toEqual([]);
        expect(html).not.toContain('id="app"');
      }
    }
  });

  it('ships valid robots.txt and sitemap.xml listing canonical mize.place URLs', () => {
    const robots = fs.readFileSync(path.resolve('apps/web/public/robots.txt'), 'utf8');
    expect(robots).toContain('User-agent: *');
    expect(robots).toContain('Allow: /');
    expect(robots).toContain('Sitemap: https://mize.place/sitemap.xml');

    const sitemap = fs.readFileSync(path.resolve('apps/web/public/sitemap.xml'), 'utf8');
    expect(sitemap).toContain('<loc>https://mize.place/</loc>');
    expect(sitemap).toContain('<loc>https://mize.place/about</loc>');
    expect(sitemap).toContain('<loc>https://mize.place/privacy</loc>');
  });
});
