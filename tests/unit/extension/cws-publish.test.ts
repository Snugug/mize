import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compareExtensionVersions,
  extractHighestCwsVersion,
  mintServiceAccountToken,
  publishToChromeWebStore,
} from '../../../scripts/cws-client.mjs';
import {
  assertValidCwsVersion,
  resolveExtensionVersion,
} from '../../../scripts/extension-version.mjs';
import { packageExtension } from '../../../scripts/package-extension.mjs';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mize-cws-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('resolveExtensionVersion', () => {
  it('appends monotonic build/commit number to base version and respects explicit overrides', () => {
    expect(
      resolveExtensionVersion('0.1.0', { env: {}, commitCount: 123 }),
    ).toBe('0.1.0.123');
    expect(
      resolveExtensionVersion('0.2.0', {
        env: { EXT_BUILD_NUMBER: '42' },
        commitCount: 123,
      }),
    ).toBe('0.2.0.42');
    expect(
      resolveExtensionVersion('0.1.0', {
        env: { EXT_VERSION: '1.0.0' },
        commitCount: 123,
      }),
    ).toBe('1.0.0');
    expect(() => assertValidCwsVersion('0.1.0.70000')).toThrow(/65535/);
  });
});

describe('packageExtension', () => {
  it('validates manifest, excludes sourcemaps/.DS_Store, and writes a valid PKZIP archive', async () => {
    const dir = await makeTempDir();
    await fs.mkdir(path.join(dir, 'icons'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Mize',
        version: '0.1.2',
        description: 'Download recipes into Mize.',
        background: { service_worker: 'service-worker.js', type: 'module' },
        side_panel: { default_path: 'sidepanel.html' },
        icons: { '128': 'icons/icon-128.png' },
      }),
    );
    await fs.writeFile(path.join(dir, 'service-worker.js'), 'console.log(1);');
    await fs.writeFile(path.join(dir, 'sidepanel.html'), '<html></html>');
    await fs.writeFile(path.join(dir, 'icons/icon-128.png'), Buffer.from([1, 2, 3]));
    await fs.writeFile(path.join(dir, 'service-worker.js.map'), '{}');
    await fs.writeFile(path.join(dir, '.DS_Store'), 'junk');

    const zipPath = path.join(dir, 'out.zip');
    const result = await packageExtension(dir, zipPath);
    const bytes = await fs.readFile(zipPath);

    expect(result.version).toBe('0.1.2');
    expect(result.fileCount).toBe(4);
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(bytes.toString('utf8')).toContain('manifest.json');
    expect(bytes.toString('utf8')).not.toContain('.DS_Store');
    expect(bytes.toString('utf8')).not.toContain('service-worker.js.map');
  });

  it('rejects manifests missing declared icons or exceeding 132-char description', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Mize',
        version: '0.1.0',
        description: 'x'.repeat(133),
      }),
    );

    await expect(packageExtension(dir, path.join(dir, 'a.zip'))).rejects.toThrow(
      /132 characters/,
    );

    await fs.writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Mize',
        version: '0.1.0',
        description: 'Valid short description',
        icons: { '128': 'icons/missing.png' },
      }),
    );

    await expect(packageExtension(dir, path.join(dir, 'b.zip'))).rejects.toThrow(
      /missing file: icons\/missing\.png/,
    );
  });
});

describe('CWS API v2 helpers & publishToChromeWebStore', () => {
  it('compares dotted numeric Chrome extension versions accurately', () => {
    expect(compareExtensionVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareExtensionVersions('0.1.1', '0.1.0')).toBe(1);
    expect(compareExtensionVersions('0.10.0', '0.2.0')).toBe(1);
    expect(compareExtensionVersions('0.1.0', '0.1.0.1')).toBe(-1);
    expect(
      extractHighestCwsVersion({
        publishedItemRevisionStatus: {
          distributionChannels: [{ crxVersion: '0.1.0' }],
        },
        submittedItemRevisionStatus: {
          distributionChannels: [{ crxVersion: '0.2.0' }],
        },
      }),
    ).toBe('0.2.0');
  });

  it('fails loudly when local version is <= remote published/submitted version', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          publishedItemRevisionStatus: {
            distributionChannels: [{ crxVersion: '0.1.0' }],
          },
        }),
        { status: 200 },
      ),
    );

    await expect(
      publishToChromeWebStore({
        publisherId: 'pub-123',
        itemId: 'ext-abc',
        zipBytes: new Uint8Array([1, 2, 3]),
        version: '0.1.0',
        accessToken: 'tok',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/not greater than remote version 0\.1\.0/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails loudly when uploadState is not SUCCEEDED or publish state is rejected/missing', async () => {
    const badUploadFetch = vi.fn(async (url: string) => {
      if (url.endsWith(':fetchStatus')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (url.endsWith(':upload')) {
        return new Response(JSON.stringify({ uploadState: 'NOT_FOUND' }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      publishToChromeWebStore({
        publisherId: 'pub-123',
        itemId: 'ext-abc',
        zipBytes: new Uint8Array([1, 2, 3]),
        version: '0.1.1',
        accessToken: 'tok',
        fetchImpl: badUploadFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/upload did not succeed/i);

    const badPublishFetch = vi.fn(async (url: string) => {
      if (url.endsWith(':fetchStatus')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (url.endsWith(':upload')) {
        return new Response(JSON.stringify({ uploadState: 'SUCCEEDED' }), {
          status: 200,
        });
      }
      if (url.endsWith(':publish')) {
        return new Response(JSON.stringify({ state: 'REJECTED' }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      publishToChromeWebStore({
        publisherId: 'pub-123',
        itemId: 'ext-abc',
        zipBytes: new Uint8Array([1, 2, 3]),
        version: '0.1.1',
        accessToken: 'tok',
        fetchImpl: badPublishFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/publish did not enter an accepted state/i);
  });

  it('fails CLI publish-extension.mjs with non-zero exit when credentials are missing', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);

    await expect(
      execFileAsync('node', [path.resolve('scripts/publish-extension.mjs')], {
        env: { PATH: process.env.PATH ?? '' },
      }),
    ).rejects.toThrow(/missing required configuration.*CWS_PUBLISHER_ID/s);
  });

  it('uploads via API v2, polls IN_PROGRESS upload until SUCCEEDED, and publishes', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    let pollCount = 0;

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method });

      if (url.endsWith(':fetchStatus') && calls.length === 1) {
        return new Response(
          JSON.stringify({
            publishedItemRevisionStatus: {
              distributionChannels: [{ crxVersion: '0.1.0' }],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/upload/v2/') && url.endsWith(':upload')) {
        return new Response(JSON.stringify({ uploadState: 'IN_PROGRESS' }), {
          status: 200,
        });
      }
      if (url.endsWith(':fetchStatus')) {
        pollCount += 1;
        return new Response(
          JSON.stringify({
            lastAsyncUploadState: pollCount >= 2 ? 'SUCCEEDED' : 'IN_PROGRESS',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith(':publish')) {
        expect(JSON.parse(String(init?.body))).toEqual({
          publishType: 'DEFAULT_PUBLISH',
        });
        return new Response(JSON.stringify({ state: 'PENDING_REVIEW' }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const res = await publishToChromeWebStore({
      publisherId: 'pub-123',
      itemId: 'ext-abc',
      zipBytes: new Uint8Array([80, 75, 3, 4]),
      version: '0.1.1',
      accessToken: 'tok-xyz',
      pollIntervalMs: 1,
      sleep: async () => {},
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res).toEqual({
      action: 'published',
      version: '0.1.1',
      remoteVersion: '0.1.0',
      state: 'PENDING_REVIEW',
    });
    expect(calls).toEqual([
      {
        url: 'https://chromewebstore.googleapis.com/v2/publishers/pub-123/items/ext-abc:fetchStatus',
        method: 'GET',
      },
      {
        url: 'https://chromewebstore.googleapis.com/upload/v2/publishers/pub-123/items/ext-abc:upload',
        method: 'POST',
      },
      {
        url: 'https://chromewebstore.googleapis.com/v2/publishers/pub-123/items/ext-abc:fetchStatus',
        method: 'GET',
      },
      {
        url: 'https://chromewebstore.googleapis.com/v2/publishers/pub-123/items/ext-abc:fetchStatus',
        method: 'GET',
      },
      {
        url: 'https://chromewebstore.googleapis.com/v2/publishers/pub-123/items/ext-abc:publish',
        method: 'POST',
      },
    ]);
  });

  it('mints a signed RS256 JWT bearer token from a Google Service Account JSON', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    let capturedAssertion = '';

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const params = new URLSearchParams(String(init?.body));
      capturedAssertion = params.get('assertion') ?? '';
      return new Response(JSON.stringify({ access_token: 'ya29.mock-token' }), {
        status: 200,
      });
    });

    const token = await mintServiceAccountToken(
      {
        client_email: 'cws-bot@mize.iam.gserviceaccount.com',
        private_key: String(privatePem),
      },
      fetchMock as unknown as typeof fetch,
    );

    expect(token).toBe('ya29.mock-token');
    const [hdr, pay, sig] = capturedAssertion.split('.');
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${hdr}.${pay}`);
    verifier.end();
    expect(
      verifier.verify(
        publicKey,
        Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64'),
      ),
    ).toBe(true);
    const decodedPayload = JSON.parse(
      Buffer.from(pay.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
        'utf8',
      ),
    );
    expect(decodedPayload.scope).toBe(
      'https://www.googleapis.com/auth/chromewebstore',
    );
  });
});
