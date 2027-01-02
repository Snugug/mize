/**
 * Zero-dependency App Store Connect API & TestFlight `.ipa` publisher.
 *
 * Uses Node 22 built-in `crypto` to sign ES256 (IEEE P1363, P-256 / prime256v1) JWTs
 * for App Store Connect API validation and TestFlight metadata, and uploads `.ipa`
 * binaries via `xcrun altool` using an allowlisted child environment and an ephemeral
 * `.p8` key file that is zero-overwritten and unlinked in `finally`.
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const ASC_API_BASE = 'https://api.appstoreconnect.apple.com/v1';
export const VALID_ASC_SUBMIT_MODES = ['upload-only', 'testflight', 'app-store'];

const KEY_ID_RE = /^[A-Za-z0-9]{6,20}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUNDLE_ID_RE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const MAX_JWT_TTL_SECONDS = 1200; // Apple App Store Connect max token lifetime is 20 minutes
const ALLOWED_ALTOOL_ENV_KEYS = [
  'PATH',
  'HOME',
  'TMPDIR',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'DEVELOPER_DIR',
  'XCODE_DEVELOPER_DIR_PATH',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
];

function base64Url(input) {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function maskSecretInCi(secret) {
  if (process.env.GITHUB_ACTIONS === 'true' && secret) {
    process.stdout.write(`::add-mask::${String(secret).replace(/[\r\n]+/g, '')}\n`);
  }
}

function sanitizeSummaryMessage(message) {
  const clean = String(message ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 240 ? `${clean.slice(0, 240)}...` : clean;
}

function buildAltoolEnv(keyDir, sourceEnv = process.env) {
  const clean = {};
  for (const key of ALLOWED_ALTOOL_ENV_KEYS) {
    if (typeof sourceEnv[key] === 'string' && sourceEnv[key].length > 0) {
      clean[key] = sourceEnv[key];
    }
  }
  clean.API_PRIVATE_KEYS_DIR = keyDir;
  return clean;
}

/**
 * Decodes an App Store Connect `.p8` private key provided either as raw PEM
 * (with real or escaped newlines) or as a base64-encoded PEM string.
 * Enforces EC P-256 (`prime256v1`) for RFC 7518 ES256 signing.
 */
export function decodeAscPrivateKey(rawKey) {
  const trimmed = String(rawKey ?? '').trim();
  if (!trimmed) {
    throw new Error('Missing ASC_PRIVATE_KEY (or ASC_PRIVATE_KEY_BASE64).');
  }

  let candidate = trimmed.includes('\\n')
    ? trimmed.replace(/\\n/g, '\n')
    : trimmed;

  if (!candidate.includes('-----BEGIN')) {
    const decoded = Buffer.from(
      candidate.replace(/\s+/g, ''),
      'base64',
    ).toString('utf8');
    if (decoded.includes('-----BEGIN') && decoded.includes('PRIVATE KEY-----')) {
      candidate = decoded;
    }
  }

  let keyObj;
  try {
    keyObj = crypto.createPrivateKey({ key: candidate, format: 'pem' });
  } catch {
    throw new Error(
      'ASC_PRIVATE_KEY is not a valid PEM-encoded or base64-encoded PKCS#8 EC private key (.p8).',
    );
  }

  if (keyObj.asymmetricKeyType !== 'ec') {
    throw new Error(
      `ASC_PRIVATE_KEY must be an EC (P-256) key for ES256 signing (got "${keyObj.asymmetricKeyType}").`,
    );
  }

  const curve = keyObj.asymmetricKeyDetails?.namedCurve;
  if (curve !== 'prime256v1') {
    throw new Error(
      `ASC_PRIVATE_KEY must use the P-256 (prime256v1) curve for ES256 signing (got "${curve ?? 'unknown'}").`,
    );
  }

  return String(keyObj.export({ type: 'pkcs8', format: 'pem' }));
}

export function validateAscConfig(config = {}) {
  const keyId = String(config.keyId ?? '').trim();
  const issuerId = String(config.issuerId ?? '').trim();
  const bundleId = String(config.bundleId ?? 'app.mize.ios').trim();
  const uploadOnly = Boolean(config.uploadOnly);
  const dryRun = Boolean(config.dryRun);
  const submitMode = uploadOnly
    ? 'upload-only'
    : String(config.submitMode ?? 'testflight').trim();
  const ipaPath = String(config.ipaPath ?? '').trim();
  const rawPrivateKey = config.privateKeyPem ?? config.privateKey ?? '';

  const errors = [];

  if (!keyId || !KEY_ID_RE.test(keyId)) {
    errors.push(
      'Invalid or missing ASC_KEY_ID (expected 6-20 alphanumeric characters).',
    );
  }
  if (!issuerId || !UUID_RE.test(issuerId)) {
    errors.push('Invalid or missing ASC_ISSUER_ID (expected UUID format).');
  }
  if (!bundleId || !BUNDLE_ID_RE.test(bundleId)) {
    errors.push(
      `Invalid ASC_BUNDLE_ID "${bundleId}" (expected reverse-DNS bundle ID, e.g. "app.mize.ios").`,
    );
  }
  if (!VALID_ASC_SUBMIT_MODES.includes(submitMode)) {
    errors.push(
      `Invalid ASC_SUBMIT_MODE "${submitMode}". Expected one of: ${VALID_ASC_SUBMIT_MODES.join(', ')}.`,
    );
  }

  let privateKeyPem = '';
  try {
    privateKeyPem = decodeAscPrivateKey(rawPrivateKey);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  if (!dryRun) {
    if (!ipaPath) {
      errors.push('Missing ASC_IPA_PATH (path to signed .ipa archive).');
    } else if (!ipaPath.toLowerCase().endsWith('.ipa')) {
      errors.push(`ASC_IPA_PATH must point to an .ipa file (got "${ipaPath}").`);
    }
  } else if (ipaPath && !ipaPath.toLowerCase().endsWith('.ipa')) {
    errors.push(`ASC_IPA_PATH must point to an .ipa file (got "${ipaPath}").`);
  }

  if (errors.length > 0) {
    throw new Error(
      `App Store Connect configuration invalid:\n- ${errors.join('\n- ')}`,
    );
  }

  return {
    keyId,
    issuerId,
    privateKeyPem,
    bundleId,
    submitMode,
    uploadOnly,
    dryRun,
    ipaPath,
  };
}

/**
 * Mints an App Store Connect API ES256 JWT using Node's built-in `crypto`
 * with IEEE P1363 raw `(r || s)` signature encoding per RFC 7518.
 */
export function mintAscJwt(options) {
  const {
    keyId,
    issuerId,
    privateKeyPem,
    nowSeconds = Math.floor(Date.now() / 1000),
    ttlSeconds = 900,
  } = options;

  if (!keyId || !KEY_ID_RE.test(String(keyId))) {
    throw new Error('Invalid ASC keyId (expected 6-20 alphanumeric characters).');
  }
  if (!issuerId || !UUID_RE.test(String(issuerId))) {
    throw new Error('Invalid ASC issuerId (expected UUID format).');
  }
  if (
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < 60 ||
    ttlSeconds > MAX_JWT_TTL_SECONDS
  ) {
    throw new Error(
      `ASC JWT ttlSeconds must be an integer between 60 and ${MAX_JWT_TTL_SECONDS}.`,
    );
  }

  const normalizedPem = decodeAscPrivateKey(privateKeyPem);
  const header = base64Url(
    JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }),
  );
  const payload = base64Url(
    JSON.stringify({
      iss: issuerId,
      iat: nowSeconds,
      exp: nowSeconds + ttlSeconds,
      aud: 'appstoreconnect-v1',
    }),
  );

  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: normalizedPem,
    dsaEncoding: 'ieee-p1363',
  });

  const token = `${signingInput}.${base64Url(signature)}`;
  maskSecretInCi(token);
  return token;
}

async function ascFetchJson(url, jwt, init = {}, fetchImpl = fetch) {
  const res = await fetchImpl(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `App Store Connect API ${init.method ?? 'GET'} failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  return text ? JSON.parse(text) : {};
}

async function scrubAndRemoveKeyDir(keyDir, keyFilePath) {
  try {
    const stat = await fs.stat(keyFilePath);
    if (stat.isFile() && stat.size > 0) {
      await fs.writeFile(keyFilePath, Buffer.alloc(stat.size, 0));
    }
    await fs.unlink(keyFilePath);
  } catch {
    // Best-effort zero-overwrite and unlink.
  }
  try {
    await fs.rm(keyDir, { recursive: true, force: true });
  } catch {
    // Best-effort directory cleanup.
  }
}

export async function publishToAppStoreConnect(options) {
  const validated = validateAscConfig(options);
  const {
    buildNumber,
    whatsNew,
    betaGroupId,
    tempBaseDir,
    fetchImpl = fetch,
    execImpl = execFileAsync,
  } = options;

  const preUploadJwt = mintAscJwt({
    keyId: validated.keyId,
    issuerId: validated.issuerId,
    privateKeyPem: validated.privateKeyPem,
  });

  const appsUrl = `${ASC_API_BASE}/apps?filter[bundleId]=${encodeURIComponent(validated.bundleId)}`;
  const appsPayload = await ascFetchJson(
    appsUrl,
    preUploadJwt,
    { method: 'GET' },
    fetchImpl,
  );
  const appRecord = Array.isArray(appsPayload?.data)
    ? appsPayload.data.find(
        (entry) => entry?.attributes?.bundleId === validated.bundleId,
      ) ?? appsPayload.data[0]
    : null;

  if (!appRecord?.id) {
    throw new Error(
      `App Store Connect credentials authenticated, but no app found for bundleId "${validated.bundleId}".`,
    );
  }

  if (validated.dryRun) {
    return {
      action: 'dry-run',
      appId: appRecord.id,
      bundleId: validated.bundleId,
      submitMode: validated.submitMode,
    };
  }

  const resolvedIpaPath = path.resolve(validated.ipaPath);
  const ipaStat = await fs.lstat(resolvedIpaPath).catch(() => null);
  if (!ipaStat || ipaStat.isSymbolicLink() || !ipaStat.isFile() || ipaStat.size === 0) {
    throw new Error(`IPA file does not exist, is a symlink, or is empty: ${resolvedIpaPath}`);
  }

  const baseDir = tempBaseDir ? path.resolve(tempBaseDir) : os.tmpdir();
  await fs.mkdir(baseDir, { recursive: true, mode: 0o700 });
  const keyDir = await fs.mkdtemp(path.join(baseDir, 'mize-asc-'));
  await fs.chmod(keyDir, 0o700).catch(() => {});
  const keyFilePath = path.join(keyDir, `AuthKey_${validated.keyId}.p8`);

  try {
    await fs.writeFile(keyFilePath, validated.privateKeyPem, {
      encoding: 'utf8',
      mode: 0o600,
    });

    await execImpl(
      'xcrun',
      [
        'altool',
        '--upload-app',
        '--type',
        'ios',
        '--file',
        resolvedIpaPath,
        '--apiKey',
        validated.keyId,
        '--apiIssuer',
        validated.issuerId,
        '--output-format',
        'json',
      ],
      {
        env: buildAltoolEnv(keyDir),
      },
    );
  } finally {
    await scrubAndRemoveKeyDir(keyDir, keyFilePath);
  }

  let testflightUpdated = false;
  if (
    validated.submitMode === 'testflight' &&
    buildNumber &&
    (whatsNew || betaGroupId)
  ) {
    const postUploadJwt = mintAscJwt({
      keyId: validated.keyId,
      issuerId: validated.issuerId,
      privateKeyPem: validated.privateKeyPem,
    });
    const buildsUrl = `${ASC_API_BASE}/builds?filter[app]=${encodeURIComponent(appRecord.id)}&filter[version]=${encodeURIComponent(String(buildNumber))}&limit=1`;
    const buildsPayload = await ascFetchJson(
      buildsUrl,
      postUploadJwt,
      { method: 'GET' },
      fetchImpl,
    );
    const buildId = buildsPayload?.data?.[0]?.id;
    if (buildId) {
      if (whatsNew && String(whatsNew).trim()) {
        await ascFetchJson(
          `${ASC_API_BASE}/betaBuildLocalizations`,
          postUploadJwt,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              data: {
                type: 'betaBuildLocalizations',
                attributes: {
                  locale: 'en-US',
                  whatsNew: String(whatsNew).trim(),
                },
                relationships: {
                  build: {
                    data: { type: 'builds', id: buildId },
                  },
                },
              },
            }),
          },
          fetchImpl,
        );
        testflightUpdated = true;
      }
      if (betaGroupId && String(betaGroupId).trim()) {
        await ascFetchJson(
          `${ASC_API_BASE}/betaGroups/${encodeURIComponent(String(betaGroupId).trim())}/relationships/builds`,
          postUploadJwt,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              data: [{ type: 'builds', id: buildId }],
            }),
          },
          fetchImpl,
        );
        testflightUpdated = true;
      }
    }
  }

  return {
    action: validated.submitMode === 'upload-only' ? 'uploaded' : 'published',
    appId: appRecord.id,
    bundleId: validated.bundleId,
    submitMode: validated.submitMode,
    ipaPath: resolvedIpaPath,
    testflightUpdated,
  };
}

async function appendStepSummary(lines) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  await fs.appendFile(summaryPath, `${lines.join('\n')}\n`, 'utf8');
}

async function main() {
  const keyId = (process.env.ASC_KEY_ID ?? '').trim();
  const issuerId = (process.env.ASC_ISSUER_ID ?? '').trim();
  const privateKey = (
    process.env.ASC_PRIVATE_KEY ??
    process.env.ASC_PRIVATE_KEY_BASE64 ??
    ''
  ).trim();
  const bundleId = (process.env.ASC_BUNDLE_ID ?? 'app.mize.ios').trim();
  const ipaPath = (process.env.ASC_IPA_PATH ?? '').trim();
  const uploadOnly = process.env.ASC_UPLOAD_ONLY === 'true';
  const dryRun = process.env.ASC_DRY_RUN === 'true';
  const submitMode = (
    process.env.ASC_SUBMIT_MODE ?? (uploadOnly ? 'upload-only' : 'testflight')
  ).trim();
  const buildNumber = (process.env.ASC_BUILD_NUMBER ?? '').trim();
  const whatsNew = (process.env.ASC_WHATS_NEW ?? '').trim();
  const betaGroupId = (process.env.ASC_BETA_GROUP_ID ?? '').trim();
  const tempBaseDir = (process.env.ASC_TEMP_DIR ?? '').trim() || undefined;

  try {
    const result = await publishToAppStoreConnect({
      keyId,
      issuerId,
      privateKey,
      bundleId,
      ipaPath,
      uploadOnly,
      dryRun,
      submitMode,
      buildNumber,
      whatsNew,
      betaGroupId,
      tempBaseDir,
    });

    console.log(
      `App Store Connect ${result.action}: ${result.bundleId} (appId=${result.appId}, mode=${result.submitMode}).`,
    );
    await appendStepSummary([
      `### App Store Connect Deploy (${result.action})`,
      '',
      `- **Bundle ID:** \`${result.bundleId}\``,
      `- **App ID:** \`${result.appId}\``,
      `- **Submit Mode:** \`${result.submitMode}\``,
      ...(buildNumber ? [`- **Build Number:** \`${buildNumber}\``] : []),
    ]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await appendStepSummary([
      '### App Store Connect Deploy Failed',
      '',
      sanitizeSummaryMessage(message),
    ]);
    throw err;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  await main();
}
