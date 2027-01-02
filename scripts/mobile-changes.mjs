/**
 * Detects whether a git commit range touches Android or iOS mobile-relevant files
 * and writes `android-metadata.json` / `ios-metadata.json` for downstream deploy workflows.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveMobileVersion } from './mobile-version.mjs';

const ZERO_SHA = '0000000000000000000000000000000000000000';
const GIT_SHA_RE = /^[0-9a-f]{40}$/i;
export const VALID_MOBILE_PLATFORMS = ['android', 'ios'];

const SHARED_EXACT_PATHS = new Set([
  'scripts/feature-flags.mjs',
  'scripts/build-share-extractor.mjs',
  'scripts/splash-devices.mjs',
  'scripts/mobile-changes.mjs',
  'scripts/mobile-version.mjs',
  'scripts/verify-native-bundles.mjs',
  'pnpm-workspace.yaml',
  'package.json',
  'pnpm-lock.yaml',
  'svelte.config.js',
  'tsconfig.json',
]);

const PLATFORM_EXACT_PATHS = {
  android: new Set([
    ...SHARED_EXACT_PATHS,
    'scripts/publish-android.mjs',
    'scripts/android-release.init.gradle',
  ]),
  ios: new Set([
    ...SHARED_EXACT_PATHS,
    'scripts/publish-ios.mjs',
  ]),
};

const PLATFORM_PREFIX_PATHS = {
  android: ['packages/core/', 'apps/web/', 'apps/android/'],
  ios: ['packages/core/', 'apps/web/', 'apps/ios/'],
};

export function assertValidMobilePlatform(platform) {
  const normalized = String(platform ?? '').trim().toLowerCase();
  if (!VALID_MOBILE_PLATFORMS.includes(normalized)) {
    throw new Error(
      `Invalid mobile platform "${platform}". Expected one of: ${VALID_MOBILE_PLATFORMS.join(', ')}.`,
    );
  }
  return normalized;
}

export function isMobilePath(platform, filePath) {
  const target = assertValidMobilePlatform(platform);
  const normalized = String(filePath).replaceAll('\\', '/').replace(/^\.\//, '');
  if (PLATFORM_EXACT_PATHS[target].has(normalized)) return true;
  if (PLATFORM_PREFIX_PATHS[target].some((prefix) => normalized.startsWith(prefix))) {
    return true;
  }
  return false;
}

function isSafeGitRef(ref, allowHead = false) {
  if (allowHead && ref === 'HEAD') return true;
  return GIT_SHA_RE.test(ref);
}

function commitExists(ref, cwd) {
  if (!isSafeGitRef(ref, true)) return false;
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

export function detectMobileChanges(platform, options = {}) {
  const target = assertValidMobilePlatform(platform);
  const cwd = options.cwd ?? process.cwd();
  const before = (options.before ?? '').trim();
  const sha = (options.sha ?? 'HEAD').trim() || 'HEAD';

  if (!before || before === ZERO_SHA) {
    return {
      platform: target,
      changed: true,
      matchedFiles: [],
      reason: 'unbounded-range',
    };
  }
  if (!isSafeGitRef(before, false) || !isSafeGitRef(sha, true)) {
    return {
      platform: target,
      changed: true,
      matchedFiles: [],
      reason: 'invalid-ref',
    };
  }
  if (!commitExists(before, cwd) || !commitExists(sha, cwd)) {
    return {
      platform: target,
      changed: true,
      matchedFiles: [],
      reason: 'missing-commit',
    };
  }

  const raw = execFileSync(
    'git',
    ['-c', 'core.quotepath=false', 'diff', '--name-only', before, sha, '--'],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  const changedFiles = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const matchedFiles = changedFiles.filter((file) => isMobilePath(target, file));

  return {
    platform: target,
    changed: matchedFiles.length > 0,
    matchedFiles,
    reason:
      matchedFiles.length > 0 ? 'matched-paths' : `no-${target}-changes`,
  };
}

export async function writeMobileMetadata(platform, options = {}) {
  const target = assertValidMobilePlatform(platform);
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const outPath = path.resolve(
    cwd,
    options.outPath ?? env.MOBILE_OUT_PATH ?? `${target}-metadata.json`,
  );
  const eventName = (options.eventName ?? env.GITHUB_EVENT_NAME ?? '').trim();
  const before = options.before ?? env.GIT_BEFORE ?? '';
  const sha = (options.sha ?? env.GIT_SHA ?? '').trim();
  const artifact = (options.artifact ?? env.MOBILE_ARTIFACT ?? '').trim();
  const signed =
    typeof options.signed === 'boolean'
      ? options.signed
      : (env.MOBILE_SIGNED ?? '').trim().toLowerCase() === 'true';

  const resolvedVersion = await resolveMobileVersion({ cwd, env });
  const versionInfo =
    target === 'android'
      ? {
          version: `${resolvedVersion.android.versionName} (${resolvedVersion.android.versionCode})`,
          versionName: resolvedVersion.android.versionName,
          versionCode: resolvedVersion.android.versionCode,
        }
      : {
          version: `${resolvedVersion.ios.marketingVersion} (${resolvedVersion.ios.buildNumber})`,
          marketingVersion: resolvedVersion.ios.marketingVersion,
          buildNumber: resolvedVersion.ios.buildNumber,
        };

  const changeInfo =
    eventName === 'push'
      ? detectMobileChanges(target, { before, sha: sha || 'HEAD', cwd })
      : {
          platform: target,
          changed: true,
          matchedFiles: [],
          reason: eventName || 'manual',
        };

  const metadata = {
    platform: target,
    ...versionInfo,
    artifact,
    signed,
    changed: changeInfo.changed,
    reason: changeInfo.reason,
    matchedFiles: changeInfo.matchedFiles,
    sha,
  };

  await fs.writeFile(outPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  return metadata;
}

function parseCliArgs(argv) {
  let platform = process.env.MOBILE_PLATFORM ?? '';
  let outPath;
  let artifact;
  let signed;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--platform' && argv[i + 1]) {
      platform = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    } else if (arg === '--artifact' && argv[i + 1]) {
      artifact = argv[++i];
    } else if (arg === '--signed') {
      signed = true;
    } else if (arg === '--unsigned') {
      signed = false;
    }
  }
  return { platform, outPath, artifact, signed };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const { platform, outPath, artifact, signed } = parseCliArgs(
    process.argv.slice(2),
  );
  const meta = await writeMobileMetadata(platform, {
    outPath,
    artifact,
    signed,
  });
  console.log(
    `${meta.platform} metadata: ${meta.version} (signed=${meta.signed}, artifact=${meta.artifact || 'none'}), changed=${meta.changed} (${meta.reason})`,
  );
}
