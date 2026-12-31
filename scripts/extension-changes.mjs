/**
 * Detects whether a git commit range touches Chrome extension-relevant files
 * and writes `extension-metadata.json` for downstream deploy workflows.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const ZERO_SHA = '0000000000000000000000000000000000000000';

const EXACT_PATHS = new Set([
  'scripts/generate-ext-icons.mjs',
  'scripts/feature-flags.mjs',
  'apps/extension/vite.extension.config.ts',
  'apps/extension/vite.content.config.ts',
  'apps/extension/tsconfig.extension.json',
  'pnpm-workspace.yaml',
  'package.json',
  'pnpm-lock.yaml',
]);

const PREFIX_PATHS = [
  'apps/extension/',
  'packages/core/src/components/recipe/',
  'packages/core/src/components/ui/',
  'packages/core/src/lib/',
  'packages/core/src/styles/',
];

export function isExtensionPath(filePath) {
  const normalized = String(filePath).replaceAll('\\', '/').replace(/^\.\//, '');
  if (EXACT_PATHS.has(normalized)) return true;
  if (PREFIX_PATHS.some((prefix) => normalized.startsWith(prefix))) return true;
  if (/^scripts\/[^/]*extension[^/]*$/.test(normalized)) return true;
  if (/^scripts\/cws-[^/]+$/.test(normalized)) return true;
  return false;
}

function commitExists(ref, cwd) {
  try {
    execFileSync('git', ['cat-file', '-e', `${ref}^{commit}`], {
      cwd,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

export function detectExtensionChanges(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const before = (options.before ?? '').trim();
  const sha = (options.sha ?? 'HEAD').trim() || 'HEAD';

  if (!before || before === ZERO_SHA) {
    return { changed: true, matchedFiles: [], reason: 'unbounded-range' };
  }
  if (!commitExists(before, cwd) || !commitExists(sha, cwd)) {
    return { changed: true, matchedFiles: [], reason: 'missing-commit' };
  }

  const raw = execFileSync('git', ['diff', '--name-only', before, sha], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const changedFiles = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const matchedFiles = changedFiles.filter(isExtensionPath);

  return {
    changed: matchedFiles.length > 0,
    matchedFiles,
    reason: matchedFiles.length > 0 ? 'matched-paths' : 'no-extension-changes',
  };
}

export async function writeExtensionMetadata(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const manifestPath = path.resolve(cwd, 'dist-extension/manifest.json');
  const outPath = path.resolve(cwd, options.outPath ?? 'extension-metadata.json');
  const eventName = (options.eventName ?? process.env.GITHUB_EVENT_NAME ?? '').trim();
  const before = options.before ?? process.env.GIT_BEFORE ?? '';
  const sha = (options.sha ?? process.env.GIT_SHA ?? '').trim();

  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const version = manifest.version;
  const zip = `dist-extension-v${version}.zip`;

  const changeInfo =
    eventName === 'push'
      ? detectExtensionChanges({ before, sha: sha || 'HEAD', cwd })
      : { changed: true, matchedFiles: [], reason: eventName || 'manual' };

  const metadata = {
    version,
    zip,
    changed: changeInfo.changed,
    reason: changeInfo.reason,
    matchedFiles: changeInfo.matchedFiles,
    sha,
  };

  await fs.writeFile(outPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  return metadata;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const meta = await writeExtensionMetadata();
  console.log(
    `Extension metadata: v${meta.version} (${meta.zip}), changed=${meta.changed} (${meta.reason})`,
  );
}
