/**
 * Verifies built native web bundles (`apps/ios/Mize/WebBundle` and
 * `apps/android/app/src/main/assets/web`) and `share-extractor.js` outputs.
 *
 * Enforces dead-code elimination (DCE) & bundle hygiene guarantees:
 * - Zero BYOK Gemini HTTP endpoint / API-key header strings (`generativelanguage.googleapis.com`, `x-goog-api-key`)
 * - Zero Google Identity Services web script / client strings (`accounts.google.com/gsi`, `google.accounts.oauth2`)
 * - Zero Service Worker / Workbox / PWA registration artifacts
 * - Zero symlinks, `.map` sourcemaps, or web-only files (`sw.js`, `manifest.webmanifest`, `splash/`, etc.)
 * - Scans `share-extractor.js` outputs with the same forbidden pattern set
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

export const FORBIDDEN_NATIVE_PATTERNS = [
  {
    name: 'BYOK Gemini endpoint',
    pattern: /generativelanguage\.googleapis\.com/i,
  },
  {
    name: 'BYOK Gemini API key header',
    pattern: /\bx-goog-api-key\b/i,
  },
  {
    name: 'Google Identity Services (GIS) script URL',
    pattern: /accounts\.google\.com\/gsi(?:\/|['"`]|$)/i,
  },
  {
    name: 'Google Identity Services (GIS) OAuth2 client',
    pattern: /\bgoogle\.accounts\.oauth2\b/,
  },
  {
    name: 'Service Worker PWA registration',
    pattern:
      /\bvirtual:pwa-register\b|\bregisterSW(?:\.js)?\b|serviceWorker\??\.register\s*\(|serviceWorker\s*\[\s*['"]register['"]\s*\]/,
  },
  {
    name: 'Service Worker script reference',
    pattern: /['"`]\/?sw\.js['"`]/,
  },
];

const FORBIDDEN_FILES = [
  'sw.js',
  'manifest.webmanifest',
  'robots.txt',
  'sitemap.xml',
  'og-image.png',
  'splash',
];

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.html',
  '.css',
  '.json',
  '.svg',
]);

async function collectFiles(rootDir, currentDir = rootDir) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const abs = path.join(currentDir, entry.name);
    const rel = path.relative(rootDir, abs).split(path.sep).join('/');
    if (entry.isSymbolicLink()) {
      results.push({ rel, abs, isDir: false, isSymlink: true });
    } else if (entry.isDirectory()) {
      results.push({ rel, abs, isDir: true, isSymlink: false });
      results.push(...(await collectFiles(rootDir, abs)));
    } else if (entry.isFile()) {
      results.push({ rel, abs, isDir: false, isSymlink: false });
    }
  }
  return results;
}

export async function verifyNativeBundle(bundleDir, label = bundleDir) {
  const violations = [];
  const indexPath = path.join(bundleDir, 'index.html');
  try {
    const stat = await fs.lstat(indexPath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size === 0) {
      violations.push(`${label}: index.html is missing, empty, or a symlink`);
    }
  } catch {
    violations.push(`${label}: missing index.html at ${indexPath}`);
    return { ok: false, scannedFiles: 0, violations };
  }

  const entries = await collectFiles(bundleDir);
  let scannedFiles = 0;

  for (const entry of entries) {
    if (entry.isSymlink) {
      violations.push(`${label}: forbidden symlink present (${entry.rel})`);
      continue;
    }

    const base = path.posix.basename(entry.rel);
    if (
      FORBIDDEN_FILES.includes(entry.rel) ||
      FORBIDDEN_FILES.includes(base) ||
      /^workbox-.*\.js$/i.test(base)
    ) {
      violations.push(`${label}: forbidden web-only artifact present (${entry.rel})`);
      continue;
    }

    if (entry.isDir) continue;
    const ext = path.extname(entry.rel).toLowerCase();
    if (ext === '.map') {
      violations.push(`${label}: forbidden sourcemap present (${entry.rel})`);
      continue;
    }
    if (!TEXT_EXTENSIONS.has(ext)) continue;

    scannedFiles += 1;
    const content = await fs.readFile(entry.abs, 'utf8');
    for (const rule of FORBIDDEN_NATIVE_PATTERNS) {
      if (rule.pattern.test(content)) {
        violations.push(`${label}: found forbidden ${rule.name} in ${entry.rel}`);
      }
    }
  }

  return {
    ok: violations.length === 0,
    scannedFiles,
    violations,
  };
}

async function verifyShareExtractorFile(filePath, label) {
  const violations = [];
  try {
    const stat = await fs.lstat(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return [`${label}: share-extractor.js is not a regular file (${filePath})`];
    }
    const content = await fs.readFile(filePath, 'utf8');
    if (content.trim().length === 0) {
      return [`${label}: share-extractor.js is empty (${filePath})`];
    }
    if (
      !content.includes('__mizeExtractRecipe') ||
      !content.includes('ExtensionPreprocessingJS')
    ) {
      violations.push(
        `${label}: share-extractor.js missing expected global hooks (${filePath})`,
      );
    }
    for (const rule of FORBIDDEN_NATIVE_PATTERNS) {
      if (rule.pattern.test(content)) {
        violations.push(
          `${label}: share-extractor.js contains forbidden ${rule.name}`,
        );
      }
    }
    return violations;
  } catch {
    return [`${label}: missing share-extractor.js at ${filePath}`];
  }
}

export async function verifyNativeTargets(options = {}) {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const targets = options.targets ?? ['ios', 'android'];
  const violations = [];
  const summary = [];

  violations.push(
    ...(await verifyShareExtractorFile(
      path.join(repoRoot, 'packages/core/dist/share-extractor.js'),
      'core',
    )),
  );

  for (const target of targets) {
    if (target === 'ios') {
      const bundle = await verifyNativeBundle(
        path.join(repoRoot, 'apps/ios/Mize/WebBundle'),
        'ios',
      );
      summary.push({ target: 'ios', scannedFiles: bundle.scannedFiles });
      violations.push(...bundle.violations);
      violations.push(
        ...(await verifyShareExtractorFile(
          path.join(
            repoRoot,
            'apps/ios/MizeShareExtension/Resources/share-extractor.js',
          ),
          'ios-extractor',
        )),
      );
    } else if (target === 'android') {
      const bundle = await verifyNativeBundle(
        path.join(repoRoot, 'apps/android/app/src/main/assets/web'),
        'android',
      );
      summary.push({ target: 'android', scannedFiles: bundle.scannedFiles });
      violations.push(...bundle.violations);
      violations.push(
        ...(await verifyShareExtractorFile(
          path.join(
            repoRoot,
            'apps/android/app/src/main/assets/extractors/share-extractor.js',
          ),
          'android-extractor',
        )),
      );
    } else {
      throw new Error(`Unknown native verification target "${target}".`);
    }
  }

  return {
    ok: violations.length === 0,
    summary,
    violations,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const args = process.argv.slice(2);
  let targets = ['ios', 'android'];
  const targetIdx = args.indexOf('--target');
  if (targetIdx !== -1 && args[targetIdx + 1]) {
    targets = [args[targetIdx + 1]];
  }
  const result = await verifyNativeTargets({ targets });
  if (!result.ok) {
    for (const v of result.violations) {
      console.error(`ERROR: ${v}`);
    }
    process.exit(1);
  }
  for (const item of result.summary) {
    console.log(
      `Verified ${item.target} native bundle (${item.scannedFiles} text files scanned, 0 BYOK/GIS/SW matches) + share-extractor.js`,
    );
  }
}
