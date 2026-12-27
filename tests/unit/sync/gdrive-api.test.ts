import { describe, expect, it, vi } from 'vitest';
import { createDriveApiClient, revisionToken } from '$lib/sync/gdrive-api';
import { DriveApiError } from '$lib/sync/gdrive-types';

describe('gdrive-api', () => {
  it('fetches account identity and paginates listAppDataFiles with trashed=false and explicit fields', async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      const auth = new Headers(init?.headers).get('Authorization');
      expect(auth).toBe('Bearer tok-1');

      if (url.includes('/about')) {
        return new Response(
          JSON.stringify({
            user: { emailAddress: 'cook@example.com', permissionId: 'p-42' },
          }),
          { status: 200 },
        );
      }
      if (url.includes('pageToken=page-2')) {
        return new Response(
          JSON.stringify({
            files: [{ id: 'f2', name: 'img-a1b2c3d4e5f60718', modifiedTime: '2026-12-26T00:00:00Z' }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          files: [{ id: 'f1', name: 'cookbook.json', headRevisionId: 'rev-1' }],
          nextPageToken: 'page-2',
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const api = createDriveApiClient({ fetchImpl, sleep: async () => {} });
    const identity = await api.fetchAccountIdentity('tok-1');
    expect(identity).toEqual({ email: 'cook@example.com', permissionId: 'p-42' });

    const files = await api.listAppDataFiles('tok-1');
    expect(files).toHaveLength(2);
    expect(urls[1]).toContain('spaces=appDataFolder');
    expect(urls[1]).toContain('q=trashed+%3D+false');
    expect(urls[1]).toContain('headRevisionId');
    expect(revisionToken(files[0])).toBe('rev-1');
    expect(revisionToken(files[1])).toBe('2026-12-26T00:00:00Z');
  });

  it('creates multipart/related binary uploads with parents:[appDataFolder] preserving exact bytes', async () => {
    const rawBytes = new Uint8Array([0, 255, 13, 10, 42, 128, 7]);
    let capturedBody: Uint8Array | null = null;
    let capturedContentType = '';
    let capturedUrl = '';

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedContentType = new Headers(init?.headers).get('Content-Type') ?? '';
      capturedBody = new Uint8Array(await (init?.body as Blob).arrayBuffer());
      return new Response(
        JSON.stringify({
          id: 'img-id-1',
          name: 'img-a1b2c3d4e5f60718',
          headRevisionId: 'rev-img-1',
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const api = createDriveApiClient({ fetchImpl, sleep: async () => {} });
    const created = await api.createAppDataFile('tok-1', {
      name: 'img-a1b2c3d4e5f60718',
      mimeType: 'image/webp',
      body: new Blob([rawBytes], { type: 'image/webp' }),
    });

    expect(created.id).toBe('img-id-1');
    expect(created.headRevisionId).toBe('rev-img-1');
    expect(capturedUrl).toContain('uploadType=multipart');
    expect(capturedUrl).toContain('fields=');
    expect(capturedContentType).toMatch(/^multipart\/related; boundary=mize_/);

    const decodedPrefix = new TextDecoder().decode(capturedBody!);
    expect(decodedPrefix).toContain('"parents":["appDataFolder"]');
    // Verify exact raw binary byte sequence survived intact inside the multipart Blob
    const bytesArr = [...capturedBody!];
    const startIdx = bytesArr.findIndex(
      (_, i) => rawBytes.every((b, j) => bytesArr[i + j] === b),
    );
    expect(startIdx).toBeGreaterThan(-1);
  });

  it('switches to uploadType=resumable when UTF-8 Blob size exceeds threshold', async () => {
    const calls: Array<{ url: string; method: string; headers: Headers }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({ url: String(input), method: init?.method ?? 'GET', headers });
      if (calls.length === 1) {
        return new Response('', {
          status: 200,
          headers: { Location: 'https://www.googleapis.com/upload/session/123' },
        });
      }
      return new Response(
        JSON.stringify({ id: 'cat-1', name: 'cookbook.json', headRevisionId: 'rev-2' }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const api = createDriveApiClient({
      fetchImpl,
      sleep: async () => {},
      resumableThresholdBytes: 16,
    });
    const entry = await api.updateFileMedia('tok-1', 'cat-1', {
      mimeType: 'application/json',
      body: JSON.stringify({ title: 'Sautéed Gruyère Croquettes' }),
    });

    expect(entry.headRevisionId).toBe('rev-2');
    expect(calls).toHaveLength(2);
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].url).toContain('uploadType=resumable');
    expect(calls[0].headers.get('X-Upload-Content-Type')).toBe('application/json');
    expect(Number(calls[0].headers.get('X-Upload-Content-Length'))).toBeGreaterThan(16);
    expect(calls[1].method).toBe('PUT');
    expect(calls[1].url).toBe('https://www.googleapis.com/upload/session/123');
  });

  it('classifies 401/403 quota/404/503 errors, retries 429 and 403 rateLimitExceeded, and passes AbortError through', async () => {
    const sleeps: number[] = [];
    let rateAttempts = 0;

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const url = String(input);
      if (url.includes('401')) return new Response('', { status: 401 });
      if (url.includes('404')) return new Response('', { status: 404 });
      if (url.includes('503')) return new Response('', { status: 503 });
      if (url.includes('quota')) {
        return new Response(
          JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }),
          { status: 403 },
        );
      }
      if (url.includes('rate403')) {
        rateAttempts += 1;
        if (rateAttempts < 3) {
          return new Response(
            JSON.stringify({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }),
            { status: 403, headers: { 'Retry-After': '1' } },
          );
        }
        return new Response(JSON.stringify({ id: 'rate403', name: 'cookbook.json' }), {
          status: 200,
        });
      }
      if (url.includes('rate429')) {
        return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
      }
      return new Response(JSON.stringify({ id: 'ok', name: 'cookbook.json' }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const api = createDriveApiClient({
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    await expect(api.getFileMetadata('t', '401')).rejects.toMatchObject({
      kind: 'auth_expired',
    });
    await expect(api.getFileMetadata('t', 'quota')).rejects.toMatchObject({
      kind: 'quota_exceeded',
    });
    await expect(api.getFileMetadata('t', '404')).rejects.toMatchObject({
      kind: 'not_found',
    });
    await expect(api.getFileMetadata('t', '503')).rejects.toMatchObject({
      kind: 'transient',
    });

    const recovered = await api.getFileMetadata('t', 'rate403');
    expect(recovered.id).toBe('rate403');
    expect(rateAttempts).toBe(3);

    await expect(api.getFileMetadata('t', 'rate429')).rejects.toBeInstanceOf(
      DriveApiError,
    );
    expect(sleeps.length).toBeGreaterThanOrEqual(5);

    const controller = new AbortController();
    controller.abort();
    await expect(
      api.getFileMetadata('t', 'ok', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
