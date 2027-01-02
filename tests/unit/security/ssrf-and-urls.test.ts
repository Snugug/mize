// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyTextInput } from '$lib/import/input';
import {
  fetchBestNativeDishPhoto,
  fetchOrCaptureNativeUrl,
  MAX_NATIVE_DISH_PHOTO_BYTES,
} from '$lib/import/native-url';
import { isSafePublicHttpUrl, parseSafePublicHttpUrl } from '$lib/net/safe-url';
import {
  _resetNativeRpcForTests,
  installNativeBridge,
} from '$lib/platform/native-rpc';
import { resolveHttpUrl } from '$lib/scrape/jsonld';
import { bytesToBase64 } from '$lib/sync/secret';
import type { ImageRecord } from '$lib/types';
import { PhotoLoader } from '../../../apps/extension/src/panel/photo-loader.svelte';
import { fetchDishImage } from '../../../apps/extension/src/scrape/image-fetch';

describe('shared SSRF guard (isSafePublicHttpUrl)', () => {
  it('allows public http and https URLs', () => {
    expect(isSafePublicHttpUrl('https://www.seriouseats.com/pasta')).toBe(true);
    expect(isSafePublicHttpUrl('http://example.org/soup?print=1')).toBe(true);
    expect(isSafePublicHttpUrl('https://1.1.1.1/recipe')).toBe(true);
    expect(isSafePublicHttpUrl('https://[2606:4700:4700::1111]/r')).toBe(true);
    expect(parseSafePublicHttpUrl('https://mize.place/sync/ABCD1234')?.host).toBe(
      'mize.place',
    );
  });

  it('blocks loopback, private RFC 1918, CGNAT, link-local, ULA, IPv4-mapped IPv6, alternate IPv4 notations, .local, and non-HTTP schemes', () => {
    const blocked = [
      'http://127.0.0.1/',
      'http://127.255.255.254:8080/admin',
      'http://localhost:5173/test',
      'http://localhost./test',
      'http://api.localhost/test',
      'http://printer.local/status',
      'http://0.0.0.0/',
      'http://10.0.0.1/secret',
      'http://172.16.0.1/',
      'http://172.31.255.254/',
      'http://192.168.1.1/',
      'http://100.64.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://[::]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:169.254.169.254]/',
      'http://[::ffff:7f00:1]/',
      'http://[fe80::1]/',
      'http://[fc00::1]/',
      'http://[fd12:3456:789a::1]/',
      'http://0177.0.0.1/',
      'http://0x7f.0.0.1/',
      'http://0x7f000001/',
      'http://2130706433/',
      'http://127.1/',
      'http://intranet/recipes',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ftp://example.com/file',
      '',
    ];

    for (const url of blocked) {
      expect(isSafePublicHttpUrl(url), `expected blocked: ${url}`).toBe(false);
    }
  });

  it('classifies private/loopback/encoded URLs as plain text rather than URLs', () => {
    for (const bad of [
      'http://127.0.0.1/secret',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.5/recipe',
      'http://[::ffff:127.0.0.1]/r',
      'http://0177.0.0.1/r',
      'http://2130706433/r',
      'http://foo.localhost/r',
      'http://localhost./r',
    ]) {
      expect(classifyTextInput(bad)).toEqual({ text: bad });
    }
  });

  it('blocks private and loopback image URLs in JSON-LD resolveHttpUrl', () => {
    expect(
      resolveHttpUrl('http://127.0.0.1/secret.jpg', 'https://example.com/r'),
    ).toBeNull();
    expect(
      resolveHttpUrl(
        'http://169.254.169.254/latest/meta-data/',
        'https://example.com/r',
      ),
    ).toBeNull();
    expect(
      resolveHttpUrl('http://[::1]/img.png', 'https://example.com/r'),
    ).toBeNull();
    expect(
      resolveHttpUrl('/images/dish.jpg', 'https://example.com/recipes/1'),
    ).toBe('https://example.com/images/dish.jpg');
  });
});

describe('native URL & dish photo SSRF / MIME / byte-cap enforcement', () => {
  let calls: Array<{ method: string; params: Record<string, unknown> }>;
  let handler: (
    method: string,
    params: Record<string, unknown>,
  ) => { ok: boolean; value: unknown };

  beforeEach(() => {
    _resetNativeRpcForTests();
    calls = [];
    handler = () => ({ ok: true, value: null });
    window.MizeAndroidBridge = {
      postMessage: (json: string) => {
        const req = JSON.parse(json) as {
          id: string;
          method: string;
          params: Record<string, unknown>;
        };
        calls.push({ method: req.method, params: req.params });
        const reply = handler(req.method, req.params);
        window.__mizeNativeCallback?.(req.id, reply.ok, reply.value);
      },
    };
    installNativeBridge();
  });

  afterEach(() => {
    delete window.MizeAndroidBridge;
    _resetNativeRpcForTests();
  });

  it('rejects private initial URLs before invoking net.fetchUrl or captureAuthenticatedPage', async () => {
    await expect(
      fetchOrCaptureNativeUrl('http://169.254.169.254/latest/meta-data/'),
    ).rejects.toMatchObject({ code: 'blocked_url' });
    expect(calls).toEqual([]);
  });

  it('blocks unsafe redirect finalUrl without steering captureAuthenticatedPage', async () => {
    handler = (method) => {
      if (method === 'net.fetchUrl') {
        return {
          ok: true,
          value: {
            ok: false,
            status: 302,
            finalUrl: 'http://127.0.0.1:8080/internal',
            contentType: 'text/html',
            html: '',
            needsAuth: true,
          },
        };
      }
      return { ok: true, value: null };
    };

    await expect(
      fetchOrCaptureNativeUrl('https://recipes.example.com/redirect'),
    ).rejects.toMatchObject({ code: 'blocked_url' });
    expect(calls.map((c) => c.method)).toEqual(['net.fetchUrl']);
  });

  it('filters unsafe imageCandidates, passes maxBytes cap, and rejects SVG MIME in fetchBestNativeDishPhoto', async () => {
    const svgBase64 = bytesToBase64(new TextEncoder().encode('<svg/>'));
    const jpgBase64 = bytesToBase64(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));

    handler = (method, params) => {
      if (method === 'net.fetchImage') {
        if (String(params.url).includes('svg')) {
          return {
            ok: true,
            value: { ok: true, base64: svgBase64, mimeType: 'image/svg+xml' },
          };
        }
        return {
          ok: true,
          value: { ok: true, base64: jpgBase64, mimeType: 'image/jpeg' },
        };
      }
      return { ok: true, value: null };
    };

    const file = await fetchBestNativeDishPhoto([
      'http://127.0.0.1/local.jpg',
      'http://10.0.0.1/lan.jpg',
      'https://cdn.example.com/bad.svg',
      'https://cdn.example.com/good.jpg',
    ]);

    expect(file).toBeDefined();
    expect(file?.type).toBe('image/jpeg');
    expect(calls).toEqual([
      {
        method: 'net.fetchImage',
        params: {
          url: 'https://cdn.example.com/bad.svg',
          maxBytes: MAX_NATIVE_DISH_PHOTO_BYTES,
        },
      },
      {
        method: 'net.fetchImage',
        params: {
          url: 'https://cdn.example.com/good.jpg',
          maxBytes: MAX_NATIVE_DISH_PHOTO_BYTES,
        },
      },
    ]);
  });
});

describe('extension SSRF & safe blob-only image rendering', () => {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:safe-local-preview');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });

  it('blocks loopback/private URLs and private redirect targets in fetchDishImage', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(
      fetchDishImage('http://127.0.0.1/secret.png', { fetchImpl }),
    ).rejects.toThrow(/unsupported/i);
    await expect(
      fetchDishImage('http://192.168.1.5/cam.jpg', { fetchImpl }),
    ).rejects.toThrow(/unsupported/i);
    expect(fetchImpl).not.toHaveBeenCalled();

    const redirectedRes = new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
    });
    Object.defineProperty(redirectedRes, 'url', {
      value: 'http://169.254.169.254/latest/meta-data/',
    });
    const fetchRedirect = vi.fn<typeof fetch>().mockResolvedValue(redirectedRes);
    await expect(
      fetchDishImage('https://example.com/dish.jpg', { fetchImpl: fetchRedirect }),
    ).rejects.toThrow(/redirect/i);
  });

  it('never renders raw remote URLs in PhotoLoader.displayUrl and drops unsafe candidates', async () => {
    let resolveFetch!: (rec: ImageRecord) => void;
    const fetchedUrls: string[] = [];
    const loader = new PhotoLoader(
      (url) =>
        new Promise<ImageRecord>((resolve) => {
          fetchedUrls.push(url);
          resolveFetch = resolve;
        }),
    );

    loader.setCandidates([
      'http://127.0.0.1/leak.jpg',
      'https://example.com/real.jpg',
    ]);
    expect(loader.candidates).toEqual(['https://example.com/real.jpg']);
    expect(loader.displayUrl).toBeNull();
    expect(fetchedUrls).toEqual(['https://example.com/real.jpg']);

    resolveFetch({
      hash: 'a'.repeat(64),
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      mimeType: 'image/webp',
      width: 600,
      height: 400,
      byteLength: 3,
    });
    await loader.ensureReady();
    expect(loader.displayUrl).toBe('blob:safe-local-preview');
    loader.dispose();
  });
});
