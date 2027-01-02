import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKFLOWS_DIR = path.resolve('.github/workflows');
const SHA_PIN_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/;

async function readWorkflowFiles(): Promise<Array<{ name: string; content: string }>> {
  const names = (await fs.readdir(WORKFLOWS_DIR)).filter(
    (name) => name.endsWith('.yml') || name.endsWith('.yaml'),
  );
  return Promise.all(
    names.map(async (name) => ({
      name,
      content: await fs.readFile(path.join(WORKFLOWS_DIR, name), 'utf8'),
    })),
  );
}

async function readWorkflow(name: string): Promise<string> {
  return fs.readFile(path.join(WORKFLOWS_DIR, name), 'utf8');
}

describe('GitHub Actions workflow security hygiene', () => {
  it('pins every third-party action uses: reference to a full 40-char commit SHA', async () => {
    const workflows = await readWorkflowFiles();
    expect(workflows.length).toBeGreaterThanOrEqual(3);

    for (const wf of workflows) {
      const lines = wf.content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const match = lines[i].match(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/);
        if (!match) continue;
        const ref = match[1].replace(/^['"]|['"]$/g, '');
        if (ref.startsWith('./')) continue;
        expect(
          SHA_PIN_RE.test(ref),
          `${wf.name}:${i + 1} action "${ref}" must be pinned to a 40-char commit SHA`,
        ).toBe(true);
      }
    }
  });

  it('never interpolates ${{ ... }} expressions inside run: shell commands', async () => {
    const workflows = await readWorkflowFiles();
    for (const wf of workflows) {
      const lines = wf.content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const singleLine = lines[i].match(/^(\s*)(?:-\s*)?run:\s*(.+)$/);
        if (!singleLine) continue;
        const indent = singleLine[1].length;
        const rhs = singleLine[2].trim();
        if (rhs === '|' || rhs === '|-' || rhs === '>' || rhs === '>-') {
          for (let j = i + 1; j < lines.length; j += 1) {
            const line = lines[j];
            if (line.trim() === '') continue;
            const lineIndent = line.match(/^(\s*)/)?.[1].length ?? 0;
            if (lineIndent <= indent) break;
            expect(
              line.includes('${{'),
              `${wf.name}:${j + 1} must not interpolate \${{ }} directly in run: block`,
            ).toBe(false);
          }
        } else {
          expect(
            rhs.includes('${{'),
            `${wf.name}:${i + 1} must not interpolate \${{ }} directly in run: command`,
          ).toBe(false);
        }
      }
    }
  });

  it('sets persist-credentials: false on every actions/checkout step and avoids write-all permissions', async () => {
    const workflows = await readWorkflowFiles();
    for (const wf of workflows) {
      expect(wf.content).not.toMatch(/permissions:\s*write-all/);
      const lines = wf.content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        if (!lines[i].includes('actions/checkout@')) continue;
        const block = lines.slice(i, i + 10).join('\n');
        expect(
          block,
          `${wf.name}:${i + 1} actions/checkout should set persist-credentials: false`,
        ).toContain('persist-credentials: false');
      }
    }
  });

  it('hardens deploy-preview.yml against PR checkout RCE, unpinned firebase-tools, and spoofed comments', async () => {
    const preview = await readWorkflow('deploy-preview.yml');
    expect(preview).toContain('environment: firebase-preview');
    expect(preview).toContain('ref: main');
    expect(preview).not.toMatch(/ref:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha/);
    expect(preview).toMatch(/firebaseToolsVersion:\s*['"]\d+\.\d+\.\d+['"]/);
    expect(preview).toContain('.user.login == "github-actions[bot]"');
    expect(preview).toContain('--paginate');
    expect(preview).toContain('.state == "open"');
  });

  it('hardens deploy.yml with main-locked dispatch, environments, main-only checkout, isolated CWS dir, and pinned firebase-tools', async () => {
    const deploy = await readWorkflow('deploy.yml');
    expect(deploy).toContain("github.event_name == 'workflow_dispatch' &&");
    expect(deploy).toContain("github.ref == 'refs/heads/main'");
    expect(deploy).toContain('environment: firebase');
    expect(deploy).toContain('environment: chrome-web-store');
    expect(deploy).toContain('environment: google-play');
    expect(deploy).toContain('environment: app-store');
    expect(deploy).not.toMatch(/ref:\s*\$\{\{\s*needs\.resolve\.outputs\.head_sha/);
    expect(deploy).toContain('path: _ext_release');
    expect(deploy).not.toMatch(/repoToken:/);
    expect(deploy).toMatch(/firebaseToolsVersion:\s*['"]\d+\.\d+\.\d+['"]/);
    expect(deploy).toContain('meta.sha !== headSha');
    expect(deploy).toContain('event=push&status=success');
  });

  it('hardens ci.yml with main-only signing environments, verified setup-gradle/setup-java SHAs, pinned XcodeGen, jarsigner, and hardened keychain', async () => {
    const ci = await readWorkflow('ci.yml');
    expect(ci).toContain('environment: android-signing');
    expect(ci).toContain('environment: ios-signing');
    expect(ci).toContain(
      'gradle/actions/setup-gradle@ed408507eac070d1f99cc633dbcf757c94c7933a',
    );
    expect(ci).toContain(
      'actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880',
    );
    expect(ci).not.toContain('brew install xcodegen');
    expect(ci).toContain('shasum -a 256 -c -');
    expect(ci).toContain('jarsigner -verify -strict');
    expect(ci).toContain('::add-mask::${KEYCHAIN_PASS}');
    expect(ci).not.toMatch(/security import[\s\S]{0,120}\s-A\s/);
  });
});
