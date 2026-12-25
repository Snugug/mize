/**
 * Two-pass MV3 Chrome extension build:
 *   1. Pass 1 (vite.extension.config.ts): sidepanel.html + service-worker.js (ESM)
 *   2. Pass 2 (vite.content.config.ts): content-extract.js (standalone classic IIFE)
 *   3. Copy manifest.json and generate real 16/48/128 px PNG icons
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';
import { generateExtensionIcons } from './generate-ext-icons.mjs';

const outDir = path.resolve('dist-extension');

await build({ configFile: path.resolve('vite.extension.config.ts') });
await build({ configFile: path.resolve('vite.content.config.ts') });
await fs.copyFile(
  path.resolve('extension/manifest.json'),
  path.join(outDir, 'manifest.json'),
);
await generateExtensionIcons(outDir);

console.log(`Built Mize Chrome extension to ${outDir}`);
