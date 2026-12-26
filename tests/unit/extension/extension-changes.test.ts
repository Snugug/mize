import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  detectExtensionChanges,
  isExtensionPath,
} from '../../../scripts/extension-changes.mjs';

const tempDirs: string[] = [];

async function makeGitRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mize-ext-changes-'));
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

function commitFile(cwd: string, relPath: string, content: string): string {
  const abs = path.join(cwd, relPath);
  execFileSync('mkdir', ['-p', path.dirname(abs)], { cwd, stdio: 'ignore' });
  execFileSync('node', [
    '-e',
    `require('node:fs').writeFileSync(${JSON.stringify(abs)}, ${JSON.stringify(content)})`,
  ]);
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

describe('isExtensionPath', () => {
  it('matches extension source, shared UI/lib/styles, scripts, and lockfile paths', () => {
    expect(isExtensionPath('extension/manifest.json')).toBe(true);
    expect(isExtensionPath('extension/sidepanel/App.svelte')).toBe(true);
    expect(isExtensionPath('scripts/build-extension.mjs')).toBe(true);
    expect(isExtensionPath('scripts/extension-changes.mjs')).toBe(true);
    expect(isExtensionPath('scripts/cws-client.mjs')).toBe(true);
    expect(isExtensionPath('scripts/generate-ext-icons.mjs')).toBe(true);
    expect(isExtensionPath('vite.extension.config.ts')).toBe(true);
    expect(isExtensionPath('vite.content.config.ts')).toBe(true);
    expect(isExtensionPath('tsconfig.extension.json')).toBe(true);
    expect(isExtensionPath('src/components/recipe/RecipeView.svelte')).toBe(true);
    expect(isExtensionPath('src/components/ui/Button.svelte')).toBe(true);
    expect(isExtensionPath('src/lib/nlp/ingredients.ts')).toBe(true);
    expect(isExtensionPath('src/styles/tokens.css')).toBe(true);
    expect(isExtensionPath('package.json')).toBe(true);
    expect(isExtensionPath('pnpm-lock.yaml')).toBe(true);
  });

  it('ignores web-only pages, views, docs, and workflow files', () => {
    expect(isExtensionPath('about.html')).toBe(false);
    expect(isExtensionPath('privacy.html')).toBe(false);
    expect(isExtensionPath('index.html')).toBe(false);
    expect(isExtensionPath('src/views/CookbookView.svelte')).toBe(false);
    expect(isExtensionPath('scripts/generate-splash-screens.mjs')).toBe(false);
    expect(isExtensionPath('.github/workflows/deploy.yml')).toBe(false);
    expect(isExtensionPath('docs/notes.md')).toBe(false);
  });
});

describe('detectExtensionChanges', () => {
  it('returns changed=false for web-only commits and changed=true when extension paths change', async () => {
    const repo = await makeGitRepo();
    const base = commitFile(repo, 'about.html', 'v1');
    const webOnly = commitFile(repo, 'about.html', 'v2');
    const extCommit = commitFile(repo, 'extension/manifest.json', '{}');

    expect(detectExtensionChanges({ before: base, sha: webOnly, cwd: repo })).toEqual({
      changed: false,
      matchedFiles: [],
      reason: 'no-extension-changes',
    });

    expect(detectExtensionChanges({ before: webOnly, sha: extCommit, cwd: repo })).toEqual({
      changed: true,
      matchedFiles: ['extension/manifest.json'],
      reason: 'matched-paths',
    });
  });

  it('defaults to changed=true when before SHA is missing or zero', async () => {
    const repo = await makeGitRepo();
    const sha = commitFile(repo, 'about.html', 'v1');

    expect(
      detectExtensionChanges({
        before: '0000000000000000000000000000000000000000',
        sha,
        cwd: repo,
      }).changed,
    ).toBe(true);

    expect(
      detectExtensionChanges({
        before: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        sha,
        cwd: repo,
      }).changed,
    ).toBe(true);
  });
});
