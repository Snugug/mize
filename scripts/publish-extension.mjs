/**
 * CLI entrypoint for publishing the built Mize Chrome extension to Chrome Web Store (API v2).
 * Reads credentials from environment variables so GitHub Actions and local releases share one path.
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

  if (!publisherId || !itemId || (!directToken && !serviceAccount)) {
    const msg =
      'Skipping Chrome Web Store deploy: set CWS_PUBLISHER_ID, CWS_EXTENSION_ID, and either CWS_SERVICE_ACCOUNT (or OIDC CWS_ACCESS_TOKEN).';
    console.log(msg);
    await appendStepSummary([
      '### Chrome Web Store Deploy Skipped',
      '',
      msg,
      '',
      'See `CHROMEWEBSTORE.md` for the one-time Chrome Web Store Developer Dashboard and GitHub Secrets setup.',
    ]);
    return;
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

  if (result.action === 'skipped') {
    console.log(result.reason);
    await appendStepSummary([
      '### Chrome Web Store Deploy Skipped',
      '',
      `- Local version: \`${result.version}\``,
      `- Chrome Web Store version: \`${result.remoteVersion}\``,
      `- ${result.reason}`,
    ]);
    return;
  }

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
}

await main();
