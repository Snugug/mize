import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertValidBuildNumber,
  assertValidMarketingVersion,
  MAX_MOBILE_BUILD_NUMBER,
  resolveMobileVersion,
} from '../../../scripts/mobile-version.mjs';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mize-mobile-ver-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('scripts/mobile-version.mjs', () => {
  it('computes deterministic monotonic Android versionCode and iOS buildNumber from base version + commit count', async () => {
    const resolved = await resolveMobileVersion({
      baseVersion: '0.2.1',
      commitCount: 145,
      env: {},
    });

    expect(resolved).toEqual({
      baseVersion: '0.2.1',
      android: {
        versionCode: 145,
        versionName: '0.2.1',
      },
      ios: {
        buildNumber: '145',
        currentProjectVersion: 145,
        marketingVersion: '0.2.1',
      },
    });
  });

  it('supports build offsets, prerelease suffix stripping, and per-platform env overrides', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'mize', version: '1.2.3-beta.1' }),
      'utf8',
    );

    const withOffset = await resolveMobileVersion({
      cwd: dir,
      commitCount: 50,
      env: { MOBILE_BUILD_OFFSET: '1000' },
    });
    expect(withOffset.android).toEqual({ versionCode: 1050, versionName: '1.2.3' });
    expect(withOffset.ios).toEqual({
      buildNumber: '1050',
      currentProjectVersion: 1050,
      marketingVersion: '1.2.3',
    });

    const withOverrides = await resolveMobileVersion({
      cwd: dir,
      commitCount: 50,
      env: {
        ANDROID_VERSION_NAME: '2.0.0',
        ANDROID_VERSION_CODE: '2001',
        IOS_MARKETING_VERSION: '2.0.1',
        IOS_BUILD_NUMBER: '2002',
      },
    });
    expect(withOverrides.android).toEqual({
      versionCode: 2001,
      versionName: '2.0.0',
    });
    expect(withOverrides.ios).toEqual({
      buildNumber: '2002',
      currentProjectVersion: 2002,
      marketingVersion: '2.0.1',
    });
  });

  it('rejects invalid marketing versions and out-of-range build numbers', async () => {
    expect(() => assertValidMarketingVersion('1.2')).toThrow(/marketing version/);
    expect(() => assertValidMarketingVersion('v1.2.3')).toThrow(/marketing version/);
    expect(() => assertValidBuildNumber(0)).toThrow(/1\.\.2100000000/);
    expect(() => assertValidBuildNumber(MAX_MOBILE_BUILD_NUMBER + 1)).toThrow(
      /1\.\.2100000000/,
    );
    await expect(
      resolveMobileVersion({
        baseVersion: '0.1.0',
        commitCount: 10,
        env: { ANDROID_VERSION_CODE: 'not-a-number' },
      }),
    ).rejects.toThrow(/Invalid ANDROID_VERSION_CODE/);
  });
});
