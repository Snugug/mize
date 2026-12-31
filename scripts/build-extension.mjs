/**
 * Two-pass MV3 Chrome extension build:
 *   1. Pass 1 (vite.extension.config.ts): sidepanel.html + service-worker.js (ESM)
 *   2. Pass 2 (vite.content.config.ts): content-extract.js (standalone classic IIFE)
 *   3. Stamp monotonic build version into dist-extension/manifest.json & generate PNG icons
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';
import { resolveExtensionVersion } from './extension-version.mjs';
import { generateExtensionIcons } from './generate-ext-icons.mjs';

const outDir = path.resolve('dist-extension');

await build({
  configFile: path.resolve('apps/extension/vite.extension.config.ts'),
});
await build({
  configFile: path.resolve('apps/extension/vite.content.config.ts'),
});

const sourceManifest = JSON.parse(
  await fs.readFile(path.resolve('apps/extension/manifest.json'), 'utf8'),
);
const resolvedVersion = resolveExtensionVersion(sourceManifest.version);
const builtManifest = {
  ...sourceManifest,
  version: resolvedVersion,
};

await fs.writeFile(
  path.join(outDir, 'manifest.json'),
  `${JSON.stringify(builtManifest, null, 2)}\n`,
  'utf8',
);
await generateExtensionIcons(outDir);

console.log(`Built Mize Chrome extension v${resolvedVersion} to ${outDir}`);
