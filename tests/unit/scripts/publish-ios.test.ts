import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodeAscPrivateKey,
  mintAscJwt,
  publishToAppStoreConnect,
  validateAscConfig,
} from '../../../scripts/publish-ios.mjs';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

const SAMPLE_ISSUER_ID = '11111111-2222-3333-4444-555555555555';
const SAMPLE_KEY_ID = 'ABC123DEF4';

function makeEcKeyPair(): { privatePem: string; publicKey: crypto.KeyObject } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  return {
    privatePem: String(privateKey.export({ type: 'pkcs8', format: 'pem' })),
    publicKey,
  };
}

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mize-ios-pub-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('scripts/publish-ios.mjs', () => {
  it('decodes raw PEM and base64-encoded P-256 .p8 keys and rejects RSA/invalid keys', () => {
    const { privatePem } = makeEcKeyPair();
    expect(decodeAscPrivateKey(privatePem)).toContain('BEGIN PRIVATE KEY');

    const b64 = Buffer.from(privatePem, 'utf8').toString('base64');
    expect(decodeAscPrivateKey(b64)).toContain('BEGIN PRIVATE KEY');

    const { privateKey: rsaKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const rsaPem = String(rsaKey.export({ type: 'pkcs8', format: 'pem' }));
    expect(() => decodeAscPrivateKey(rsaPem)).toThrow(/must be an EC/);

    const { privateKey: p384Key } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'P-384',
    });
    const p384Pem = String(p384Key.export({ type: 'pkcs8', format: 'pem' }));
    expect(() => decodeAscPrivateKey(p384Pem)).toThrow(/prime256v1/);
    expect(() => decodeAscPrivateKey('not-a-key')).toThrow(/not a valid PEM/);
  });

  it('validates App Store Connect config, rejects path traversal, and never echoes raw keyId/issuerId in errors', () => {
    const { privatePem } = makeEcKeyPair();
    const ok = validateAscConfig({
      keyId: SAMPLE_KEY_ID,
      issuerId: SAMPLE_ISSUER_ID,
      privateKey: privatePem,
      bundleId: 'app.mize.ios',
      ipaPath: 'Mize.ipa',
      uploadOnly: true,
    });
    expect(ok.submitMode).toBe('upload-only');

    let errMsg = '';
    try {
      validateAscConfig({
        keyId: '../../secret-key-id',
        issuerId: 'secret-not-a-uuid',
        privateKey: '',
        ipaPath: 'Mize.zip',
      });
    } catch (err) {
      errMsg = err instanceof Error ? err.message : String(err);
    }
    expect(errMsg).toMatch(/App Store Connect configuration invalid/);
    expect(errMsg).not.toContain('secret-key-id');
    expect(errMsg).not.toContain('secret-not-a-uuid');
  });

  it('mints a verifiable ES256 (IEEE P1363) JWT for App Store Connect API', () => {
    const { privatePem, publicKey } = makeEcKeyPair();
    const jwt = mintAscJwt({
      keyId: SAMPLE_KEY_ID,
      issuerId: SAMPLE_ISSUER_ID,
      privateKeyPem: privatePem,
      nowSeconds: 1_700_000_000,
      ttlSeconds: 600,
    });

    const [hdr, pay, sig] = jwt.split('.');
    const header = JSON.parse(
      Buffer.from(hdr.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
        'utf8',
      ),
    );
    const payload = JSON.parse(
      Buffer.from(pay.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
        'utf8',
      ),
    );
    expect(header).toEqual({ alg: 'ES256', kid: SAMPLE_KEY_ID, typ: 'JWT' });
    expect(payload).toEqual({
      iss: SAMPLE_ISSUER_ID,
      iat: 1_700_000_000,
      exp: 1_700_000_600,
      aud: 'appstoreconnect-v1',
    });

    const sigBuf = Buffer.from(
      sig.replace(/-/g, '+').replace(/_/g, '/'),
      'base64',
    );
    expect(sigBuf.length).toBe(64); // raw IEEE P1363 r||s for P-256
    expect(
      crypto.verify(
        'sha256',
        Buffer.from(`${hdr}.${pay}`, 'utf8'),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        sigBuf,
      ),
    ).toBe(true);
  });

  it('uploads IPA with allowlisted child env, ephemeral .p8 key, updates TestFlight metadata, and removes key dir in finally', async () => {
    const { privatePem } = makeEcKeyPair();
    const tmpDir = await makeTempDir();
    const ipaPath = path.join(tmpDir, 'mize-ios-v0.1.0-42.ipa');
    await fs.writeFile(ipaPath, Buffer.from([80, 75, 3, 4]));

    const prevKeyEnv = process.env.ASC_PRIVATE_KEY;
    process.env.ASC_PRIVATE_KEY = 'DO_NOT_LEAK_TO_ALTOOL';

    let capturedKeyDir = '';
    const execMock = vi.fn(
      async (
        file: string,
        args: string[],
        options?: { env?: NodeJS.ProcessEnv },
      ) => {
        expect(file).toBe('xcrun');
        expect(args).toContain('altool');
        expect(args).toContain('--upload-app');
        expect(args).toContain(ipaPath);
        expect(options?.env?.ASC_PRIVATE_KEY).toBeUndefined();
        capturedKeyDir = options?.env?.API_PRIVATE_KEYS_DIR ?? '';
        expect(capturedKeyDir).toBeTruthy();
        const keyFile = path.join(capturedKeyDir, `AuthKey_${SAMPLE_KEY_ID}.p8`);
        const contents = await fs.readFile(keyFile, 'utf8');
        expect(contents).toContain('BEGIN PRIVATE KEY');
        return { stdout: '{}', stderr: '' };
      },
    );

    const apiCalls: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      apiCalls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.includes('/v1/apps?filter[bundleId]=')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'app-999', attributes: { bundleId: 'app.mize.ios' } }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/v1/builds?filter[app]=app-999')) {
        return new Response(JSON.stringify({ data: [{ id: 'build-77' }] }), {
          status: 200,
        });
      }
      if (url.endsWith('/v1/betaBuildLocalizations')) {
        return new Response(JSON.stringify({ data: { id: 'loc-1' } }), {
          status: 201,
        });
      }
      if (url.endsWith('/v1/betaGroups/grp-1/relationships/builds')) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected ASC API call: ${url}`);
    });

    try {
      const result = await publishToAppStoreConnect({
        keyId: SAMPLE_KEY_ID,
        issuerId: SAMPLE_ISSUER_ID,
        privateKey: privatePem,
        bundleId: 'app.mize.ios',
        ipaPath,
        buildNumber: '42',
        whatsNew: 'TestFlight build 42',
        betaGroupId: 'grp-1',
        tempBaseDir: path.join(tmpDir, 'keys'),
        fetchImpl: fetchMock as unknown as typeof fetch,
        execImpl: execMock,
      });

      expect(result).toEqual({
        action: 'published',
        appId: 'app-999',
        bundleId: 'app.mize.ios',
        submitMode: 'testflight',
        ipaPath,
        testflightUpdated: true,
      });
      expect(execMock).toHaveBeenCalledTimes(1);
      expect(apiCalls).toHaveLength(4);
      await expect(fs.access(capturedKeyDir)).rejects.toThrow();
    } finally {
      if (prevKeyEnv === undefined) {
        delete process.env.ASC_PRIVATE_KEY;
      } else {
        process.env.ASC_PRIVATE_KEY = prevKeyEnv;
      }
    }
  });

  it('cleans up ephemeral .p8 key even when xcrun altool fails', async () => {
    const { privatePem } = makeEcKeyPair();
    const tmpDir = await makeTempDir();
    const ipaPath = path.join(tmpDir, 'mize.ipa');
    await fs.writeFile(ipaPath, Buffer.from([1, 2, 3]));

    let capturedKeyDir = '';
    const failingExec = vi.fn(
      async (
        _file: string,
        _args: string[],
        options?: { env?: NodeJS.ProcessEnv },
      ) => {
        capturedKeyDir = options?.env?.API_PRIVATE_KEYS_DIR ?? '';
        throw new Error('altool upload failed');
      },
    );

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [{ id: 'app-999', attributes: { bundleId: 'app.mize.ios' } }],
        }),
        { status: 200 },
      ),
    );

    await expect(
      publishToAppStoreConnect({
        keyId: SAMPLE_KEY_ID,
        issuerId: SAMPLE_ISSUER_ID,
        privateKey: privatePem,
        bundleId: 'app.mize.ios',
        ipaPath,
        tempBaseDir: path.join(tmpDir, 'keys'),
        fetchImpl: fetchMock as unknown as typeof fetch,
        execImpl: failingExec,
      }),
    ).rejects.toThrow(/altool upload failed/);

    expect(capturedKeyDir).toBeTruthy();
    await expect(fs.access(capturedKeyDir)).rejects.toThrow();
  });

  it('exits non-zero when CLI is invoked without credentials', async () => {
    await expect(
      execFileAsync('node', [path.resolve('scripts/publish-ios.mjs')], {
        env: { PATH: process.env.PATH ?? '' },
      }),
    ).rejects.toThrow(/App Store Connect configuration invalid/);
  });
});
