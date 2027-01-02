/**
 * Monotonic Chrome Web Store version resolver:
 * Stamps `<major>.<minor>.<patch>.<build>` into `dist-extension/manifest.json`
 * from `apps/extension/manifest.json`'s base version + git commit count (or explicit env overrides),
 * keeping every commit strictly greater than the last while leaving the source manifest clean.
 */
import { execFileSync } from 'node:child_process';

const MAX_CWS_SEGMENT = 65535;
const CWS_VERSION_RE = /^\d+(?:\.\d+){0,3}$/;

export function assertValidCwsVersion(version) {
  if (typeof version !== 'string' || !CWS_VERSION_RE.test(version)) {
    throw new Error(
      `Invalid Chrome Web Store version "${version}": expected 1-4 dot-separated integers.`,
    );
  }
  const parts = version.split('.').map(Number);
  for (const part of parts) {
    if (!Number.isInteger(part) || part < 0 || part > MAX_CWS_SEGMENT) {
      throw new Error(
        `Invalid Chrome Web Store version "${version}": each segment must be 0..${MAX_CWS_SEGMENT}.`,
      );
    }
  }
  return version;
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

export function resolveExtensionVersion(baseVersion, options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const explicit = (env.EXT_VERSION ?? '').trim();
  if (explicit) {
    return assertValidCwsVersion(explicit);
  }

  assertValidCwsVersion(baseVersion);
  const baseParts = baseVersion.split('.').map(Number);
  const major = baseParts[0] ?? 0;
  const minor = baseParts[1] ?? 0;
  const patch = baseParts[2] ?? 0;

  let buildNumber = null;
  const explicitBuild = (env.EXT_BUILD_NUMBER ?? '').trim();
  if (explicitBuild) {
    const parsed = Number(explicitBuild);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_CWS_SEGMENT) {
      throw new Error(`Invalid EXT_BUILD_NUMBER "${explicitBuild}".`);
    }
    buildNumber = parsed;
  } else if (typeof options.commitCount === 'number') {
    buildNumber = options.commitCount;
  } else {
    buildNumber = readGitCommitCount(cwd);
  }

  if (buildNumber === null) {
    const runNum = Number((env.GITHUB_RUN_NUMBER ?? '').trim());
    if (Number.isInteger(runNum) && runNum > 0) {
      buildNumber = runNum;
    }
  }

  if (buildNumber !== null && buildNumber > 0) {
    return assertValidCwsVersion(`${major}.${minor}.${patch}.${buildNumber}`);
  }
  return assertValidCwsVersion(`${major}.${minor}.${patch}`);
}
