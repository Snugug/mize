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
});
