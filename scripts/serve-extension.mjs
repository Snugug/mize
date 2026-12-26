/**
 * Minimal local static HTTP server serving `dist-extension/` for Playwright E2E verification.
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const ROOT = path.resolve('dist-extension');
const PORT = Number(process.env.EXT_PORT ?? 4174);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

const server = http.createServer(async (req, res) => {
  const urlPath = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`).pathname;
  const relPath = urlPath === '/' ? 'sidepanel.html' : urlPath.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT, relPath);

  if (resolved !== ROOT && !resolved.startsWith(ROOT + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  try {
    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  } catch {
    res.writeHead(404).end('Not Found');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Serving dist-extension at http://127.0.0.1:${PORT}`);
});
