import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import {
  extractHighestTrackVersionCode,
  mintPlayAccessToken,
  normalizeReleaseNotes,
  PLAY_SCOPE,
  publishToGooglePlay,
  validatePlayConfig,
} from '../../../scripts/publish-android.mjs';

const execFileAsync = promisify(execFile);

describe('scripts/publish-android.mjs', () => {
  it('validates Google Play configuration, tracks, statuses, rollout fractions, and release notes', () => {
    const valid = validatePlayConfig({
      packageName: 'place.mize.app',
      track: 'internal',
      uploadOnly: true,
      accessToken: 'ya29.token',
      aabPath: 'mize-android.aab',
      releaseNotes: 'Bug fixes and recipe import improvements.',
    });
    expect(valid.releaseStatus).toBe('draft');
    expect(valid.releaseNotes).toEqual([
      {
        language: 'en-US',
        text: 'Bug fixes and recipe import improvements.',
      },
    ]);

    expect(() =>
      validatePlayConfig({
        packageName: 'invalid',
        track: 'nightly',
        releaseStatus: 'inProgress',
        userFraction: 1.5,
        aabPath: 'app.apk',
      }),
    ).toThrow(/Google Play configuration invalid/);

    expect(() => normalizeReleaseNotes('x'.repeat(501))).toThrow(
      /exceeds 500 characters/,
    );
  });

  it('mints an RS256 OAuth2 access token scoped strictly to androidpublisher', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const privatePem = String(
      privateKey.export({ type: 'pkcs8', format: 'pem' }),
    );
    let assertion = '';

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body));
      assertion = body.get('assertion') ?? '';
      return new Response(JSON.stringify({ access_token: 'ya29.play-tok' }), {
        status: 200,
      });
    });

    const token = await mintPlayAccessToken(
      {
        client_email: 'play-bot@mize.iam.gserviceaccount.com',
        private_key: privatePem,
      },
      fetchMock as unknown as typeof fetch,
    );

    expect(token).toBe('ya29.play-tok');
    const [hdr, pay, sig] = assertion.split('.');
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${hdr}.${pay}`);
    verifier.end();
    expect(
      verifier.verify(
        publicKey,
        Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64'),
      ),
    ).toBe(true);
    const decoded = JSON.parse(
      Buffer.from(pay.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
        'utf8',
      ),
    );
    expect(decoded.scope).toBe(PLAY_SCOPE);
    expect(decoded.exp - decoded.iat).toBe(300);

    await expect(
      mintPlayAccessToken(
        {
          client_email: 'play-bot@mize.iam.gserviceaccount.com',
          private_key: privatePem,
          token_uri: 'https://evil.example/steal',
        },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/Disallowed Google OAuth token_uri/);
  });

  it('publishes an AAB through edits.insert -> bundles.upload -> tracks.update -> edits.commit', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url });

      if (method === 'POST' && url.endsWith('/edits')) {
        return new Response(JSON.stringify({ id: 'edit-42' }), { status: 200 });
      }
      if (method === 'GET' && url.endsWith('/edits/edit-42/tracks/internal')) {
        return new Response(
          JSON.stringify({
            releases: [{ versionCodes: ['10'] }],
          }),
          { status: 200 },
        );
      }
      if (method === 'POST' && url.includes('/bundles?uploadType=media')) {
        return new Response(JSON.stringify({ versionCode: 11 }), {
          status: 200,
        });
      }
      if (method === 'PUT' && url.endsWith('/edits/edit-42/tracks/internal')) {
        const payload = JSON.parse(String(init?.body));
        expect(payload).toEqual({
          track: 'internal',
          releases: [
            {
              name: '0.1.0 (11)',
              versionCodes: ['11'],
              status: 'completed',
              releaseNotes: [{ language: 'en-US', text: 'Initial release' }],
            },
          ],
        });
        return new Response(JSON.stringify(payload), { status: 200 });
      }
      if (method === 'POST' && url.endsWith('/edits/edit-42:commit')) {
        return new Response(JSON.stringify({ id: 'edit-42' }), { status: 200 });
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    });

    const res = await publishToGooglePlay({
      packageName: 'place.mize.app',
      track: 'internal',
      accessToken: 'ya29.oidc',
      aabBytes: new Uint8Array([80, 75, 3, 4]),
      expectedVersionCode: 11,
      releaseName: '0.1.0 (11)',
      releaseNotes: 'Initial release',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res).toEqual({
      action: 'published',
      packageName: 'place.mize.app',
      track: 'internal',
      releaseStatus: 'completed',
      versionCode: 11,
      editId: 'edit-42',
    });
    expect(calls.map((c) => c.method)).toEqual([
      'POST',
      'GET',
      'POST',
      'PUT',
      'POST',
    ]);
  });

  it('supports dry-run validate+delete and cleans up edits on version collision', async () => {
    expect(
      extractHighestTrackVersionCode({
        releases: [{ versionCodes: ['5', '9'] }, { versionCodes: ['7'] }],
      }),
    ).toBe(9);

    const dryRunCalls: string[] = [];
    const dryFetch = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      dryRunCalls.push(`${method} ${url.split('/edits')[1] || '/edits'}`);
      if (method === 'POST' && url.endsWith('/edits')) {
        return new Response(JSON.stringify({ id: 'e-dry' }), { status: 200 });
      }
      if (method === 'POST' && url.includes('/bundles?uploadType=media')) {
        return new Response(JSON.stringify({ versionCode: 20 }), { status: 200 });
      }
      if (method === 'PUT' && url.endsWith('/tracks/beta')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (method === 'POST' && url.endsWith(':validate')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (method === 'DELETE' && url.endsWith('/edits/e-dry')) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected: ${method} ${url}`);
    });

    const dryRes = await publishToGooglePlay({
      packageName: 'place.mize.app',
      track: 'beta',
      uploadOnly: true,
      dryRun: true,
      accessToken: 'ya29.dry',
      aabBytes: new Uint8Array([1, 2, 3]),
      fetchImpl: dryFetch as unknown as typeof fetch,
    });
    expect(dryRes.action).toBe('dry-run');
    expect(dryRes.releaseStatus).toBe('draft');
    expect(dryRunCalls.at(-1)).toBe('DELETE /e-dry');

    let deletedOnAbort = false;
    const collisionFetch = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'POST' && url.endsWith('/edits')) {
        return new Response(JSON.stringify({ id: 'e-col' }), { status: 200 });
      }
      if (method === 'GET' && url.endsWith('/tracks/internal')) {
        return new Response(
          JSON.stringify({ releases: [{ versionCodes: ['25'] }] }),
          { status: 200 },
        );
      }
      if (method === 'DELETE' && url.endsWith('/edits/e-col')) {
        deletedOnAbort = true;
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected: ${method} ${url}`);
    });

    await expect(
      publishToGooglePlay({
        packageName: 'place.mize.app',
        track: 'internal',
        accessToken: 'ya29.col',
        aabBytes: new Uint8Array([1, 2, 3]),
        expectedVersionCode: 25,
        fetchImpl: collisionFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/not greater than existing track "internal" versionCode 25/);
    expect(deletedOnAbort).toBe(true);
  });

  it('exits non-zero when CLI is invoked without credentials', async () => {
    await expect(
      execFileAsync('node', [path.resolve('scripts/publish-android.mjs')], {
        env: { PATH: process.env.PATH ?? '' },
      }),
    ).rejects.toThrow(/Google Play configuration invalid/);
  });
});
