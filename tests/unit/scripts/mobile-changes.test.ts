import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertValidMobilePlatform,
  detectMobileChanges,
  isMobilePath,
  writeMobileMetadata,
} from '../../../scripts/mobile-changes.mjs';

const tempDirs: string[] = [];

async function makeGitRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mize-mobile-changes-'));
  tempDirs.push(dir);
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], {
    cwd: dir,
    stdio: 'ignore',
  });
  execFileSync('git', ['config', 'user.name', 'Test'], {
    cwd: dir,
    stdio: 'ignore',
  });
  return dir;
}

async function commitFile(
  cwd: string,
  relPath: string,
  content: string,
): Promise<string> {
  const abs = path.join(cwd, relPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, 'utf8');
  execFileSync('git', ['add', relPath], { cwd, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', `update ${relPath}`], {
    cwd,
    stdio: 'ignore',
  });
  return execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('scripts/mobile-changes.mjs', () => {
  it('validates supported mobile platforms', () => {
    expect(assertValidMobilePlatform('android')).toBe('android');
    expect(assertValidMobilePlatform('IOS')).toBe('ios');
    expect(() => assertValidMobilePlatform('windows')).toThrow(
      /Invalid mobile platform/,
    );
  });

  it('isolates Android and iOS paths while matching shared core/web/scripts/lockfile', () => {
    // Shared paths trigger both
    for (const shared of [
      'packages/core/src/lib/db/recipes.ts',
      'apps/web/src/App.svelte',
      'apps/web/vite.config.ts',
      'scripts/feature-flags.mjs',
      'scripts/build-share-extractor.mjs',
      'scripts/splash-devices.mjs',
      'package.json',
      'pnpm-lock.yaml',
    ]) {
      expect(isMobilePath('android', shared)).toBe(true);
      expect(isMobilePath('ios', shared)).toBe(true);
    }

    // Platform-specific isolation
    expect(isMobilePath('android', 'apps/android/app/build.gradle.kts')).toBe(
      true,
    );
    expect(isMobilePath('android', 'scripts/publish-android.mjs')).toBe(true);
    expect(isMobilePath('android', 'apps/ios/project.yml')).toBe(false);
    expect(isMobilePath('android', 'scripts/publish-ios.mjs')).toBe(false);

    expect(isMobilePath('ios', 'apps/ios/project.yml')).toBe(true);
    expect(isMobilePath('ios', 'scripts/publish-ios.mjs')).toBe(true);
    expect(isMobilePath('ios', 'apps/android/app/build.gradle.kts')).toBe(
      false,
    );
    expect(isMobilePath('ios', 'scripts/publish-android.mjs')).toBe(false);

    // Unrelated paths trigger neither
    for (const ignored of [
      'apps/extension/manifest.json',
      'docs/ci-deploy.md',
      '.github/workflows/ci.yml',
      'scripts/publish-extension.mjs',
    ]) {
      expect(isMobilePath('android', ignored)).toBe(false);
      expect(isMobilePath('ios', ignored)).toBe(false);
    }
  });

  it('detects changes across real git commits and handles unbounded/missing ranges', async () => {
    const repo = await makeGitRepo();
    const base = await commitFile(repo, 'docs/readme.md', 'v1');
    const iosCommit = await commitFile(repo, 'apps/ios/project.yml', 'name: Mize');
    const androidCommit = await commitFile(
      repo,
      'apps/android/gradle.properties',
      'android.useAndroidX=true',
    );
    const coreCommit = await commitFile(
      repo,
      'packages/core/src/lib/test.ts',
      'export const x = 1;',
    );

    expect(
      detectMobileChanges('ios', { before: base, sha: iosCommit, cwd: repo }),
    ).toEqual({
      platform: 'ios',
      changed: true,
      matchedFiles: ['apps/ios/project.yml'],
      reason: 'matched-paths',
    });

    expect(
      detectMobileChanges('android', {
        before: base,
        sha: iosCommit,
        cwd: repo,
      }),
    ).toEqual({
      platform: 'android',
      changed: false,
      matchedFiles: [],
      reason: 'no-android-changes',
    });

    expect(
      detectMobileChanges('ios', {
        before: iosCommit,
        sha: androidCommit,
        cwd: repo,
      }),
    ).toEqual({
      platform: 'ios',
      changed: false,
      matchedFiles: [],
      reason: 'no-ios-changes',
    });

    expect(
      detectMobileChanges('android', {
        before: androidCommit,
        sha: coreCommit,
        cwd: repo,
      }).changed,
    ).toBe(true);
    expect(
      detectMobileChanges('ios', {
        before: androidCommit,
        sha: coreCommit,
        cwd: repo,
      }).changed,
    ).toBe(true);

    expect(
      detectMobileChanges('android', {
        before: '0000000000000000000000000000000000000000',
        sha: coreCommit,
        cwd: repo,
      }).reason,
    ).toBe('unbounded-range');

    expect(
      detectMobileChanges('ios', {
        before: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        sha: coreCommit,
        cwd: repo,
      }).reason,
    ).toBe('missing-commit');
  });

  it('writes android-metadata.json and ios-metadata.json with resolved versions', async () => {
    const repo = await makeGitRepo();
    const base = await commitFile(
      repo,
      'package.json',
      JSON.stringify({ name: 'mize', version: '0.3.0' }),
    );
    const androidCommit = await commitFile(
      repo,
      'apps/android/settings.gradle.kts',
      'rootProject.name = "MizeAndroid"',
    );

    const androidMeta = await writeMobileMetadata('android', {
      cwd: repo,
      eventName: 'push',
      before: base,
      sha: androidCommit,
      artifact: 'mize-android-v0.3.0-2.aab',
      signed: true,
    });
    expect(androidMeta).toEqual({
      platform: 'android',
      version: '0.3.0 (2)',
      versionName: '0.3.0',
      versionCode: 2,
      artifact: 'mize-android-v0.3.0-2.aab',
      signed: true,
      changed: true,
      reason: 'matched-paths',
      matchedFiles: ['apps/android/settings.gradle.kts'],
      sha: androidCommit,
    });

    const iosMeta = await writeMobileMetadata('ios', {
      cwd: repo,
      eventName: 'push',
      before: base,
      sha: androidCommit,
      artifact: '',
      signed: false,
    });
    expect(iosMeta).toEqual({
      platform: 'ios',
      version: '0.3.0 (2)',
      marketingVersion: '0.3.0',
      buildNumber: '2',
      artifact: '',
      signed: false,
      changed: false,
      reason: 'no-ios-changes',
      matchedFiles: [],
      sha: androidCommit,
    });

    const onDisk = JSON.parse(
      await fs.readFile(path.join(repo, 'android-metadata.json'), 'utf8'),
    );
    expect(onDisk.versionCode).toBe(2);
  });
});
