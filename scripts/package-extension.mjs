/**
 * Pure-Node Chrome Web Store ZIP packager with manifest validation.
 * Produces a deterministic PKZIP archive with `manifest.json` at the root
 * and excludes dev/sourcemap/OS junk files.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { assertValidCwsVersion } from './extension-version.mjs';

const EXCLUDED_NAMES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'CHROMEWEBSTORE.md',
  'README.md',
]);

const EXCLUDED_EXTS = new Set(['.map']);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed (2.0)
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(8, 8); // deflate compression
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0x5421, 12); // deterministic DOS date (2022-01-01)
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra length

    localParts.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central dir header signature
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8 flag
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt16LE(0, 12); // mod time
    central.writeUInt16LE(0x5421, 14); // mod date
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra len
    central.writeUInt16LE(0, 32); // comment len
    central.writeUInt16LE(0, 34); // disk start
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42); // relative offset

    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

async function collectFiles(rootDir, currentDir = rootDir) {
  const dirents = await fs.readdir(currentDir, { withFileTypes: true });
  const files = [];
  for (const dirent of dirents) {
    if (EXCLUDED_NAMES.has(dirent.name)) continue;
    const abs = path.join(currentDir, dirent.name);
    if (dirent.isDirectory()) {
      files.push(...(await collectFiles(rootDir, abs)));
    } else if (dirent.isFile()) {
      if (EXCLUDED_EXTS.has(path.extname(dirent.name).toLowerCase())) continue;
      const rel = path.relative(rootDir, abs).split(path.sep).join('/');
      files.push({ name: rel, abs });
    }
  }
  return files;
}

export async function validateDistManifest(distDir) {
  const manifestPath = path.join(distDir, 'manifest.json');
  const raw = await fs.readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(raw);

  if (manifest.manifest_version !== 3) {
    throw new Error('manifest.json must declare manifest_version: 3.');
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) {
    throw new Error('manifest.json must declare a non-empty name.');
  }
  assertValidCwsVersion(manifest.version);
  if (
    typeof manifest.description === 'string' &&
    manifest.description.length > 132
  ) {
    throw new Error(
      `manifest.json description exceeds 132 characters (${manifest.description.length}).`,
    );
  }

  const requiredFiles = [
    manifest.background?.service_worker,
    manifest.side_panel?.default_path,
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
  ].filter((p) => typeof p === 'string' && p.length > 0);

  const resolvedDistDir = path.resolve(distDir);
  for (const relPath of new Set(requiredFiles)) {
    if (path.isAbsolute(relPath)) {
      throw new Error(
        `manifest.json references disallowed absolute path: ${relPath}`,
      );
    }
    const abs = path.resolve(resolvedDistDir, relPath);
    if (abs !== resolvedDistDir && !abs.startsWith(resolvedDistDir + path.sep)) {
      throw new Error(
        `manifest.json references path escaping dist directory: ${relPath}`,
      );
    }
    try {
      const stat = await fs.lstat(abs);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`manifest.json references non-regular file: ${relPath}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('manifest.json references')) {
        throw err;
      }
      throw new Error(`manifest.json references missing file: ${relPath}`);
    }
  }

  return manifest;
}

export async function packageExtension(
  distDir = path.resolve('dist-extension'),
  outPath,
) {
  const manifest = await validateDistManifest(distDir);
  const collected = (await collectFiles(distDir)).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const entries = await Promise.all(
    collected.map(async ({ name, abs }) => ({
      name,
      data: await fs.readFile(abs),
    })),
  );

  const zipBuffer = buildZipBuffer(entries);
  const targetPath =
    outPath ?? path.resolve(`dist-extension-v${manifest.version}.zip`);
  await fs.writeFile(targetPath, zipBuffer);

  return {
    manifest,
    version: manifest.version,
    zipPath: targetPath,
    byteLength: zipBuffer.length,
    fileCount: entries.length,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const result = await packageExtension();
  console.log(
    `Packaged ${result.manifest.name} v${result.version} (${result.fileCount} files, ${(result.byteLength / 1024).toFixed(1)} KiB) -> ${result.zipPath}`,
  );
}
