/**
 * Pure-Node Chrome Web Store API v2 client (`chromewebstore.googleapis.com`).
 * Supports Google Service Account JWT auth (RS256) or pre-minted OIDC access tokens,
 * idempotent version checks via `:fetchStatus`, async upload polling, and `:publish`.
 */
import crypto from 'node:crypto';

const CWS_API_BASE = 'https://chromewebstore.googleapis.com';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CWS_SCOPE = 'https://www.googleapis.com/auth/chromewebstore';

function base64Url(input) {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function compareExtensionVersions(a, b) {
  const pa = String(a).split('.').map((n) => Number(n));
  const pb = String(b).split('.').map((n) => Number(n));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

export function extractHighestCwsVersion(statusPayload) {
  const versions = [];
  for (const rev of [
    statusPayload?.publishedItemRevisionStatus,
    statusPayload?.submittedItemRevisionStatus,
  ]) {
    const channels = rev?.distributionChannels;
    if (!Array.isArray(channels)) continue;
    for (const ch of channels) {
      if (typeof ch?.crxVersion === 'string' && /^\d+(?:\.\d+){0,3}$/.test(ch.crxVersion)) {
        versions.push(ch.crxVersion);
      }
    }
  }
  if (versions.length === 0) return null;
  return versions.reduce((best, curr) =>
    compareExtensionVersions(curr, best) > 0 ? curr : best,
  );
}

function maskSecretInCi(secret) {
  if (process.env.GITHUB_ACTIONS === 'true' && secret) {
    process.stdout.write(`::add-mask::${String(secret).replace(/[\r\n]+/g, '')}\n`);
  }
}

/**
 * Exchange a Google Service Account JSON key for a short-lived OAuth2 access token
 * scoped strictly to `https://www.googleapis.com/auth/chromewebstore`.
 */
export async function mintServiceAccountToken(
  serviceAccountJson,
  fetchImpl = fetch,
) {
  let creds;
  try {
    creds =
      typeof serviceAccountJson === 'string'
        ? JSON.parse(serviceAccountJson)
        : serviceAccountJson;
  } catch {
    throw new Error('CWS_SERVICE_ACCOUNT is not valid JSON.');
  }

  if (!creds?.client_email || !creds?.private_key) {
    throw new Error(
      'CWS_SERVICE_ACCOUNT must be a valid Google Service Account JSON containing client_email and private_key.',
    );
  }

  if (creds.token_uri && String(creds.token_uri).trim() !== OAUTH_TOKEN_URL) {
    throw new Error(
      `Disallowed Google OAuth token_uri: only ${OAUTH_TOKEN_URL} is permitted.`,
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({
      iss: creds.client_email,
      scope: CWS_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: now,
      exp: now + 300,
    }),
  );

  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64Url(signer.sign(creds.private_key));
  const assertion = `${signingInput}.${signature}`;

  const res = await fetchImpl(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `Google OAuth token exchange failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  const parsed = JSON.parse(text);
  if (!parsed.access_token) {
    throw new Error('Google OAuth response did not include an access_token.');
  }
  maskSecretInCi(parsed.access_token);
  return parsed.access_token;
}

async function readJsonOrThrow(res, label) {
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Chrome Web Store ${label} failed (${res.status}): ${text}`);
  }
  return text ? JSON.parse(text) : {};
}

function isInProgressUpload(state) {
  return state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS';
}

const ACCEPTED_PUBLISH_STATES = new Set([
  'PENDING_REVIEW',
  'STAGED',
  'PUBLISHED',
  'PUBLISHED_TO_TESTERS',
]);

export async function publishToChromeWebStore(options) {
  const {
    publisherId,
    itemId,
    zipBytes,
    version,
    accessToken,
    publishType = 'DEFAULT_PUBLISH',
    uploadOnly = false,
    force = false,
    pollIntervalMs = 5000,
    maxPollAttempts = 24,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = options;

  if (!publisherId || !itemId || !accessToken) {
    throw new Error(
      'Chrome Web Store deploy requires non-empty publisherId, itemId, and accessToken.',
    );
  }
  if (!zipBytes || zipBytes.byteLength === 0) {
    throw new Error('Chrome Web Store deploy requires a non-empty extension ZIP.');
  }
  if (!version) {
    throw new Error('Chrome Web Store deploy requires a manifest version.');
  }

  const resourcePath = `publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(itemId)}`;
  const authHeader = { Authorization: `Bearer ${accessToken}` };

  const statusUrl = `${CWS_API_BASE}/v2/${resourcePath}:fetchStatus`;
  const statusRes = await fetchImpl(statusUrl, {
    method: 'GET',
    headers: authHeader,
  });
  const currentStatus = await readJsonOrThrow(statusRes, 'fetchStatus');
  const highestRemote = extractHighestCwsVersion(currentStatus);

  if (
    !force &&
    highestRemote &&
    compareExtensionVersions(version, highestRemote) <= 0
  ) {
    throw new Error(
      `Chrome Web Store deploy aborted: local version ${version} is not greater than remote version ${highestRemote}. Bump the version or re-run with force=true.`,
    );
  }

  const uploadUrl = `${CWS_API_BASE}/upload/v2/${resourcePath}:upload`;
  const uploadRes = await fetchImpl(uploadUrl, {
    method: 'POST',
    headers: {
      ...authHeader,
      'Content-Type': 'application/zip',
    },
    body: zipBytes,
  });
  const uploadPayload = await readJsonOrThrow(uploadRes, 'upload');
  let uploadState = uploadPayload.uploadState;
  let attempts = 0;

  while (isInProgressUpload(uploadState)) {
    attempts += 1;
    if (attempts > maxPollAttempts) {
      throw new Error(
        `Timed out waiting for Chrome Web Store async upload after ${maxPollAttempts} polls.`,
      );
    }
    await sleep(pollIntervalMs);
    const pollRes = await fetchImpl(statusUrl, {
      method: 'GET',
      headers: authHeader,
    });
    const pollStatus = await readJsonOrThrow(pollRes, 'fetchStatus (poll)');
    uploadState = pollStatus.lastAsyncUploadState;
  }

  if (uploadState !== 'SUCCEEDED') {
    throw new Error(
      `Chrome Web Store upload did not succeed (uploadState=${JSON.stringify(uploadState)}, payload=${JSON.stringify(uploadPayload)}).`,
    );
  }

  if (uploadOnly) {
    return {
      action: 'uploaded',
      version,
      remoteVersion: highestRemote,
      uploadState,
    };
  }

  const publishUrl = `${CWS_API_BASE}/v2/${resourcePath}:publish`;
  const publishRes = await fetchImpl(publishUrl, {
    method: 'POST',
    headers: {
      ...authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ publishType }),
  });
  const publishPayload = await readJsonOrThrow(publishRes, 'publish');
  const state = publishPayload.state;

  if (!ACCEPTED_PUBLISH_STATES.has(state)) {
    throw new Error(
      `Chrome Web Store publish did not enter an accepted state (state=${JSON.stringify(state)}, payload=${JSON.stringify(publishPayload)}).`,
    );
  }

  return {
    action: 'published',
    version,
    remoteVersion: highestRemote,
    state,
  };
}
