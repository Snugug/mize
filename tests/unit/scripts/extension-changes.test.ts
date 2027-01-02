import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  detectExtensionChanges,
  isExtensionPath,
  writeExtensionMetadata,
} from '../../../scripts/extension-changes.mjs';

const tempDirs: string[] = [];

async function makeGitRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mize-scripts-ext-'));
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

describe('scripts/extension-changes.mjs (monorepo paths)', () => {
  it('matches monorepo extension and shared core paths while rejecting native/web-only paths', () => {
    expect(isExtensionPath('apps/extension/manifest.json')).toBe(true);
    expect(isExtensionPath('apps/extension/vite.extension.config.ts')).toBe(true);
    expect(isExtensionPath('packages/core/package.json')).toBe(true);
    expect(isExtensionPath('packages/core/src/index.ts')).toBe(true);
    expect(isExtensionPath('packages/core/src/lib/db/recipes.ts')).toBe(true);
    expect(isExtensionPath('svelte.config.js')).toBe(true);

    expect(isExtensionPath('apps/ios/Mize/App/MizeApp.swift')).toBe(false);
    expect(isExtensionPath('apps/android/app/build.gradle.kts')).toBe(false);
    expect(isExtensionPath('apps/web/src/App.svelte')).toBe(false);
    expect(isExtensionPath('src/App.svelte')).toBe(false);
    expect(isExtensionPath('extension/manifest.json')).toBe(false);
  });

  it('writes extension-metadata.json reflecting push diffs', async () => {
    const repo = await makeGitRepo();
    const base = await commitFile(repo, 'apps/ios/README.md', 'v1');
    const iosOnly = await commitFile(repo, 'apps/ios/README.md', 'v2');
    await fs.mkdir(path.join(repo, 'dist-extension'), { recursive: true });
    await fs.writeFile(
      path.join(repo, 'dist-extension/manifest.json'),
      JSON.stringify({ version: '0.1.0.42' }),
      'utf8',
    );

    const meta = await writeExtensionMetadata({
      cwd: repo,
      eventName: 'push',
      before: base,
      sha: iosOnly,
    });

    expect(meta).toEqual({
      version: '0.1.0.42',
      zip: 'dist-extension-v0.1.0.42.zip',
      changed: false,
      reason: 'no-extension-changes',
      matchedFiles: [],
      sha: iosOnly,
    });

    const coreCommit = await commitFile(
      repo,
      'packages/core/src/index.ts',
      'export {};',
    );
    expect(
      detectExtensionChanges({ cwd: repo, before: iosOnly, sha: coreCommit }),
    ).toEqual({
      changed: true,
      matchedFiles: ['packages/core/src/index.ts'],
      reason: 'matched-paths',
    });

    expect(
      detectExtensionChanges({ cwd: repo, before: '--output=/tmp/pwn', sha: coreCommit }),
    ).toEqual({
      changed: true,
      matchedFiles: [],
      reason: 'invalid-ref',
    });

    await fs.writeFile(
      path.join(repo, 'dist-extension/manifest.json'),
      JSON.stringify({ version: '0.1.0\ndeploy_google_play=true' }),
      'utf8',
    );
    await expect(
      writeExtensionMetadata({
        cwd: repo,
        eventName: 'push',
        before: base,
        sha: iosOnly,
      }),
    ).rejects.toThrow(/Invalid Chrome Web Store version/);

    const { packageExtension } = await import(
      '../../../scripts/package-extension.mjs'
    );
    await fs.writeFile(path.join(repo, 'secret.txt'), 'secret', 'utf8');
    await fs.writeFile(
      path.join(repo, 'dist-extension/manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Mize',
        version: '0.1.0',
        icons: { '128': '../secret.txt' },
      }),
      'utf8',
    );
    await expect(
      packageExtension(
        path.join(repo, 'dist-extension'),
        path.join(repo, 'out.zip'),
      ),
    ).rejects.toThrow(/escaping dist directory/);
  });
});
