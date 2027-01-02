/**
 * CLI entrypoint for publishing the built Mize Chrome extension to Chrome Web Store (API v2).
 * Reads credentials from environment variables so GitHub Actions and local releases share one path.
 * Fails loudly unless the Chrome Web Store API confirms the upload (and publish, unless upload-only).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  mintServiceAccountToken,
  publishToChromeWebStore,
} from './cws-client.mjs';
import { packageExtension } from './package-extension.mjs';

async function appendStepSummary(lines) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  await fs.appendFile(summaryPath, `${lines.join('\n')}\n`, 'utf8');
}

function sanitizeSummaryMessage(message) {
  const clean = String(message ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 240 ? `${clean.slice(0, 240)}...` : clean;
}

async function fail(message) {
  await appendStepSummary([
    '### Chrome Web Store Deploy Failed',
    '',
    sanitizeSummaryMessage(message),
  ]);
  throw new Error(message);
}

async function main() {
  const publisherId = (process.env.CWS_PUBLISHER_ID ?? '').trim();
  const itemId = (process.env.CWS_EXTENSION_ID ?? '').trim();
  const directToken = (process.env.CWS_ACCESS_TOKEN ?? '').trim();
  const serviceAccount = (process.env.CWS_SERVICE_ACCOUNT ?? '').trim();
  const uploadOnly = process.env.CWS_UPLOAD_ONLY === 'true';
  const force = process.env.CWS_FORCE === 'true';
  const publishType =
    process.env.CWS_PUBLISH_TYPE === 'STAGED_PUBLISH'
      ? 'STAGED_PUBLISH'
      : 'DEFAULT_PUBLISH';

  const missing = [];
  if (!publisherId) missing.push('CWS_PUBLISHER_ID');
  if (!itemId) missing.push('CWS_EXTENSION_ID');
  if (!directToken && !serviceAccount) {
    missing.push('CWS_SERVICE_ACCOUNT (or OIDC CWS_ACCESS_TOKEN)');
  }
  if (missing.length > 0) {
    await fail(
      `Chrome Web Store deploy failed: missing required configuration: ${missing.join(', ')}.`,
    );
  }

  const zipPathArg = (process.env.CWS_ZIP_PATH ?? '').trim();
  const versionArg = (process.env.CWS_VERSION ?? '').trim();
  const pkg = zipPathArg
    ? {
        zipPath: path.resolve(zipPathArg),
        version:
          versionArg ||
          JSON.parse(
            await fs.readFile(path.resolve('dist-extension/manifest.json'), 'utf8'),
          ).version,
      }
    : await packageExtension();

  const zipBytes = await fs.readFile(pkg.zipPath);
  const accessToken =
    directToken || (await mintServiceAccountToken(serviceAccount));

  const result = await publishToChromeWebStore({
    publisherId,
    itemId,
    zipBytes,
    version: pkg.version,
    accessToken,
    publishType,
    uploadOnly,
    force,
  });

  if (result.action === 'uploaded') {
    console.log(
      `Uploaded Mize Chrome extension v${result.version} as a draft (${result.uploadState}).`,
    );
    await appendStepSummary([
      '### Chrome Web Store Draft Uploaded',
      '',
      `- Version: \`${result.version}\``,
      `- Upload state: \`${result.uploadState}\``,
    ]);
    return;
  }

  if (result.action === 'published') {
    console.log(
      `Submitted Mize Chrome extension v${result.version} to Chrome Web Store (${result.state}, ${publishType}).`,
    );
    await appendStepSummary([
      '### Chrome Web Store Published',
      '',
      `- Version: \`${result.version}\``,
      `- Publish type: \`${publishType}\``,
      `- Store state: \`${result.state}\``,
    ]);
    return;
  }

  await fail(
    `Chrome Web Store deploy did not produce a confirmed upload or publish result: ${JSON.stringify(result)}`,
  );
}

await main();
