/**
 * Deterministic monotonic version resolver for native Android (Google Play)
 * and iOS (App Store Connect / TestFlight) builds.
 *
 * Computes:
 * - Android: `versionCode` (1..2100000000) and `versionName` (`major.minor.patch`)
 * - iOS: `CURRENT_PROJECT_VERSION` (buildNumber) and `MARKETING_VERSION` (`major.minor.patch`)
 *
 * Sources base marketing version from root `package.json` and monotonic build number
 * from git commit count (with optional `MOBILE_BUILD_OFFSET` or explicit env overrides),
 * preventing store upload collisions without dirtying tracked native project files.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_MOBILE_BUILD_NUMBER = 2_100_000_000;
const MARKETING_VERSION_RE = /^\d+\.\d+\.\d+$/;

export function assertValidMarketingVersion(version) {
  if (typeof version !== 'string' || !MARKETING_VERSION_RE.test(version)) {
    throw new Error(
      `Invalid mobile marketing version "${version}": expected 3 dot-separated non-negative integers (major.minor.patch).`,
    );
  }
  const parts = version.split('.').map(Number);
  for (const part of parts) {
    if (!Number.isInteger(part) || part < 0 || part > 99999) {
      throw new Error(
        `Invalid mobile marketing version "${version}": each segment must be 0..99999.`,
      );
    }
  }
  return version;
}

export function assertValidBuildNumber(value, label = 'build number') {
  const num = typeof value === 'string' ? Number(value.trim()) : value;
  if (
    typeof num !== 'number' ||
    !Number.isInteger(num) ||
    num < 1 ||
    num > MAX_MOBILE_BUILD_NUMBER
  ) {
    throw new Error(
      `Invalid ${label} "${value}": expected integer in range 1..${MAX_MOBILE_BUILD_NUMBER}.`,
    );
  }
  return num;
}

function readGitCommitCount(cwd) {
  try {
    const out = execFileSync('git', ['rev-list', '--count', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const count = Number(out);
    return Number.isInteger(count) && count > 0 ? count : null;
  } catch {
    return null;
  }
}

function parseNonNegativeInt(raw, label) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0;
  const parsed = Number(String(raw).trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_MOBILE_BUILD_NUMBER) {
    throw new Error(
      `Invalid ${label} "${raw}": expected non-negative integer <= ${MAX_MOBILE_BUILD_NUMBER}.`,
    );
  }
  return parsed;
}

function normalizeBaseVersion(raw) {
  const trimmed = String(raw ?? '').trim();
  // Strip optional SemVer prerelease/build suffix (e.g. "0.1.0-beta.1" -> "0.1.0")
  const core = trimmed.split(/[-+]/, 1)[0];
  return assertValidMarketingVersion(core);
}

export async function resolveMobileVersion(options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();

  let rawBaseVersion = options.baseVersion;
  if (!rawBaseVersion) {
    const pkgPath = path.resolve(cwd, 'package.json');
    const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
    rawBaseVersion = pkg.version;
  }
  const baseVersion = normalizeBaseVersion(rawBaseVersion);

  const sharedName = (env.MOBILE_VERSION_NAME ?? '').trim();
  const androidVersionName = assertValidMarketingVersion(
    (env.ANDROID_VERSION_NAME ?? '').trim() || sharedName || baseVersion,
  );
  const iosMarketingVersion = assertValidMarketingVersion(
    (env.IOS_MARKETING_VERSION ?? '').trim() || sharedName || baseVersion,
  );

  const offset = parseNonNegativeInt(
    options.buildOffset ?? env.MOBILE_BUILD_OFFSET,
    'MOBILE_BUILD_OFFSET',
  );

  let autoCount = null;
  if (typeof options.commitCount === 'number') {
    autoCount = assertValidBuildNumber(options.commitCount, 'commitCount');
  } else {
    autoCount = readGitCommitCount(cwd);
  }
  if (autoCount === null) {
    const runNum = Number((env.GITHUB_RUN_NUMBER ?? '').trim());
    if (Number.isInteger(runNum) && runNum > 0) {
      autoCount = runNum;
    } else {
      autoCount = 1;
    }
  }

  const defaultBuildNumber = assertValidBuildNumber(
    autoCount + offset,
    'computed build number',
  );
  const sharedBuildRaw = (env.MOBILE_BUILD_NUMBER ?? '').trim();
  const sharedBuild = sharedBuildRaw
    ? assertValidBuildNumber(sharedBuildRaw, 'MOBILE_BUILD_NUMBER')
    : defaultBuildNumber;

  const androidCodeRaw = (env.ANDROID_VERSION_CODE ?? '').trim();
  const androidVersionCode = androidCodeRaw
    ? assertValidBuildNumber(androidCodeRaw, 'ANDROID_VERSION_CODE')
    : sharedBuild;

  const iosBuildRaw = (env.IOS_BUILD_NUMBER ?? '').trim();
  const iosBuildNumber = iosBuildRaw
    ? assertValidBuildNumber(iosBuildRaw, 'IOS_BUILD_NUMBER')
    : sharedBuild;

  return {
    baseVersion,
    android: {
      versionCode: androidVersionCode,
      versionName: androidVersionName,
    },
    ios: {
      buildNumber: String(iosBuildNumber),
      currentProjectVersion: iosBuildNumber,
      marketingVersion: iosMarketingVersion,
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const args = new Set(process.argv.slice(2));
  const resolved = await resolveMobileVersion();

  if (args.has('--github-output') && process.env.GITHUB_OUTPUT) {
    const lines = [
      `android_version_code=${resolved.android.versionCode}`,
      `android_version_name=${resolved.android.versionName}`,
      `ios_build_number=${resolved.ios.buildNumber}`,
      `ios_marketing_version=${resolved.ios.marketingVersion}`,
    ];
    await fs.appendFile(
      process.env.GITHUB_OUTPUT,
      `${lines.join('\n')}\n`,
      'utf8',
    );
  }

  if (args.has('--env')) {
    console.log(`ANDROID_VERSION_CODE=${resolved.android.versionCode}`);
    console.log(`ANDROID_VERSION_NAME=${resolved.android.versionName}`);
    console.log(`IOS_BUILD_NUMBER=${resolved.ios.buildNumber}`);
    console.log(`IOS_MARKETING_VERSION=${resolved.ios.marketingVersion}`);
  } else {
    console.log(JSON.stringify(resolved, null, 2));
  }
}
