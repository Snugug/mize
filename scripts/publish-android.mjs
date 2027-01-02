/**
 * Zero-dependency Google Play Developer API v3 (`androidpublisher/v3`) publisher for Android `.aab` bundles.
 *
 * Supports:
 * - Pre-minted Google Cloud OIDC WIF access token (`PLAY_ACCESS_TOKEN`)
 * - Google Service Account JSON JWT exchange (`PLAY_SERVICE_ACCOUNT`)
 * - Tracks: `internal`, `alpha`, `beta`, `production`
 * - Release statuses: `completed`, `draft`, `halted`, `inProgress`
 * - Optional `releaseNotes`, `uploadOnly` (forces `draft` status), and `dryRun` (validates edit then deletes it)
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PLAY_API_BASE = 'https://androidpublisher.googleapis.com';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const PLAY_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

export const VALID_PLAY_TRACKS = ['internal', 'alpha', 'beta', 'production'];
export const VALID_PLAY_RELEASE_STATUSES = [
  'completed',
  'draft',
  'halted',
  'inProgress',
];

const PACKAGE_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const MAX_RELEASE_NOTE_LENGTH = 500;

function base64Url(input) {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function normalizeReleaseNotes(releaseNotes, defaultLanguage = 'en-US') {
  if (!releaseNotes) return undefined;
  let items;
  if (typeof releaseNotes === 'string') {
    const trimmed = releaseNotes.trim();
    if (!trimmed) return undefined;
    items = [{ language: defaultLanguage, text: trimmed }];
  } else if (Array.isArray(releaseNotes)) {
    items = releaseNotes
      .map((entry) => ({
        language: String(entry?.language ?? defaultLanguage).trim() || defaultLanguage,
        text: String(entry?.text ?? '').trim(),
      }))
      .filter((entry) => entry.text.length > 0);
  } else {
    throw new Error(
      'Invalid releaseNotes: expected a string or array of { language, text } objects.',
    );
  }

  if (items.length === 0) return undefined;
  for (const item of items) {
    if (item.text.length > MAX_RELEASE_NOTE_LENGTH) {
      throw new Error(
        `Google Play release note for "${item.language}" exceeds ${MAX_RELEASE_NOTE_LENGTH} characters (${item.text.length}).`,
      );
    }
  }
  return items;
}

export function validatePlayConfig(config = {}) {
  const packageName = String(config.packageName ?? '').trim();
  const track = String(config.track ?? 'internal').trim();
  const uploadOnly = Boolean(config.uploadOnly);
  const dryRun = Boolean(config.dryRun);
  const releaseStatus = uploadOnly
    ? 'draft'
    : String(config.releaseStatus ?? 'completed').trim();
  const accessToken = String(config.accessToken ?? '').trim();
  const serviceAccount = config.serviceAccount;
  const aabPath = String(config.aabPath ?? '').trim();
  const aabBytes = config.aabBytes;
  const userFraction =
    config.userFraction === undefined || config.userFraction === null || config.userFraction === ''
      ? undefined
      : Number(config.userFraction);

  const errors = [];

  if (!packageName || !PACKAGE_NAME_RE.test(packageName)) {
    errors.push(
      `Invalid or missing PLAY_PACKAGE_NAME "${packageName}" (expected e.g. "place.mize.app").`,
    );
  }
  if (!VALID_PLAY_TRACKS.includes(track)) {
    errors.push(
      `Invalid PLAY_TRACK "${track}". Expected one of: ${VALID_PLAY_TRACKS.join(', ')}.`,
    );
  }
  if (!VALID_PLAY_RELEASE_STATUSES.includes(releaseStatus)) {
    errors.push(
      `Invalid PLAY_RELEASE_STATUS "${releaseStatus}". Expected one of: ${VALID_PLAY_RELEASE_STATUSES.join(', ')}.`,
    );
  }
  if (releaseStatus === 'inProgress') {
    if (
      typeof userFraction !== 'number' ||
      !Number.isFinite(userFraction) ||
      userFraction <= 0 ||
      userFraction >= 1
    ) {
      errors.push(
        'PLAY_USER_FRACTION must be a number strictly between 0 and 1 when releaseStatus is "inProgress".',
      );
    }
  } else if (userFraction !== undefined) {
    errors.push(
      'PLAY_USER_FRACTION is only valid when releaseStatus is "inProgress".',
    );
  }

  const hasServiceAccount =
    typeof serviceAccount === 'string'
      ? serviceAccount.trim().length > 0
      : Boolean(serviceAccount && typeof serviceAccount === 'object');
  if (!accessToken && !hasServiceAccount) {
    errors.push(
      'Missing credentials: provide PLAY_ACCESS_TOKEN (OIDC WIF) or PLAY_SERVICE_ACCOUNT.',
    );
  }

  const hasBytes = Boolean(aabBytes && aabBytes.byteLength > 0);
  if (!hasBytes) {
    if (!aabPath) {
      errors.push('Missing PLAY_AAB_PATH (path to signed .aab bundle).');
    } else if (!aabPath.toLowerCase().endsWith('.aab')) {
      errors.push(`PLAY_AAB_PATH must point to an .aab file (got "${aabPath}").`);
    }
  }

  let releaseNotes;
  try {
    releaseNotes = normalizeReleaseNotes(config.releaseNotes);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  if (errors.length > 0) {
    throw new Error(`Google Play configuration invalid:\n- ${errors.join('\n- ')}`);
  }

  return {
    packageName,
    track,
    releaseStatus,
    uploadOnly,
    dryRun,
    userFraction,
    releaseNotes,
    aabPath,
    hasAccessToken: Boolean(accessToken),
    hasServiceAccount,
  };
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

/**
 * Exchange a Google Service Account JSON key for a short-lived OAuth2 access token
 * scoped strictly to `https://www.googleapis.com/auth/androidpublisher`.
 */
export async function mintPlayAccessToken(serviceAccountJson, fetchImpl = fetch) {
  let creds;
  try {
    creds =
      typeof serviceAccountJson === 'string'
        ? JSON.parse(serviceAccountJson)
        : serviceAccountJson;
  } catch {
    throw new Error('PLAY_SERVICE_ACCOUNT is not valid JSON.');
  }

  if (!creds?.client_email || !creds?.private_key) {
    throw new Error(
      'PLAY_SERVICE_ACCOUNT must be a valid Google Service Account JSON containing client_email and private_key.',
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
      scope: PLAY_SCOPE,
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
    throw new Error(`Google Play ${label} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : {};
}

export function extractHighestTrackVersionCode(trackPayload) {
  const releases = trackPayload?.releases;
  if (!Array.isArray(releases)) return null;
  let highest = null;
  for (const rel of releases) {
    const codes = rel?.versionCodes;
    if (!Array.isArray(codes)) continue;
    for (const raw of codes) {
      const code = Number(raw);
      if (Number.isInteger(code) && (highest === null || code > highest)) {
        highest = code;
      }
    }
  }
  return highest;
}

export async function publishToGooglePlay(options) {
  const validated = validatePlayConfig(options);
  const {
    aabBytes,
    accessToken: providedToken,
    serviceAccount,
    releaseName,
    expectedVersionCode,
    force = false,
    changesNotSentForReview = false,
    fetchImpl = fetch,
  } = options;

  const bytes = aabBytes ?? (await fs.readFile(path.resolve(validated.aabPath)));
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Google Play deploy requires a non-empty .aab file.');
  }

  const accessToken =
    (providedToken ?? '').trim() ||
    (await mintPlayAccessToken(serviceAccount, fetchImpl));

  const pkg = encodeURIComponent(validated.packageName);
  const trackEnc = encodeURIComponent(validated.track);
  const authHeader = { Authorization: `Bearer ${accessToken}` };
  const editsBase = `${PLAY_API_BASE}/androidpublisher/v3/applications/${pkg}/edits`;

  const createRes = await fetchImpl(editsBase, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const edit = await readJsonOrThrow(createRes, 'edits.insert');
  const editId = edit.id;
  if (!editId) {
    throw new Error('Google Play edits.insert did not return an edit id.');
  }

  const editUrl = `${editsBase}/${encodeURIComponent(editId)}`;
  let committed = false;

  try {
    if (!force && expectedVersionCode !== undefined && expectedVersionCode !== null) {
      const trackGetRes = await fetchImpl(`${editUrl}/tracks/${trackEnc}`, {
        method: 'GET',
        headers: authHeader,
      });
      if (trackGetRes.ok) {
        const trackPayload = JSON.parse((await trackGetRes.text()) || '{}');
        const highestRemote = extractHighestTrackVersionCode(trackPayload);
        if (highestRemote !== null && Number(expectedVersionCode) <= highestRemote) {
          throw new Error(
            `Google Play deploy aborted: versionCode ${expectedVersionCode} is not greater than existing track "${validated.track}" versionCode ${highestRemote}. Bump versionCode or re-run with force=true.`,
          );
        }
      }
    }

    const uploadUrl = `${PLAY_API_BASE}/upload/androidpublisher/v3/applications/${pkg}/edits/${encodeURIComponent(editId)}/bundles?uploadType=media`;
    const uploadRes = await fetchImpl(uploadUrl, {
      method: 'POST',
      headers: {
        ...authHeader,
        'Content-Type': 'application/octet-stream',
      },
      body: bytes,
    });
    const bundle = await readJsonOrThrow(uploadRes, 'bundles.upload');
    const versionCode = Number(bundle.versionCode);
    if (!Number.isInteger(versionCode) || versionCode < 1) {
      throw new Error(
        `Google Play bundles.upload returned invalid versionCode: ${JSON.stringify(bundle)}`,
      );
    }

    const releasePayload = {
      versionCodes: [String(versionCode)],
      status: validated.releaseStatus,
    };
    if (releaseName && String(releaseName).trim()) {
      releasePayload.name = String(releaseName).trim();
    }
    if (validated.releaseNotes) {
      releasePayload.releaseNotes = validated.releaseNotes;
    }
    if (validated.userFraction !== undefined) {
      releasePayload.userFraction = validated.userFraction;
    }

    const trackUpdateRes = await fetchImpl(`${editUrl}/tracks/${trackEnc}`, {
      method: 'PUT',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        track: validated.track,
        releases: [releasePayload],
      }),
    });
    await readJsonOrThrow(trackUpdateRes, 'tracks.update');

    if (validated.dryRun) {
      const validateRes = await fetchImpl(`${editUrl}:validate`, {
        method: 'POST',
        headers: authHeader,
      });
      await readJsonOrThrow(validateRes, 'edits.validate');
      return {
        action: 'dry-run',
        packageName: validated.packageName,
        track: validated.track,
        releaseStatus: validated.releaseStatus,
        versionCode,
        editId,
      };
    }

    const commitQuery = changesNotSentForReview
      ? '?changesNotSentForReview=true'
      : '';
    const commitRes = await fetchImpl(`${editUrl}:commit${commitQuery}`, {
      method: 'POST',
      headers: authHeader,
    });
    await readJsonOrThrow(commitRes, 'edits.commit');
    committed = true;

    return {
      action: validated.uploadOnly ? 'uploaded' : 'published',
      packageName: validated.packageName,
      track: validated.track,
      releaseStatus: validated.releaseStatus,
      versionCode,
      editId,
    };
  } finally {
    if (!committed) {
      try {
        await fetchImpl(editUrl, {
          method: 'DELETE',
          headers: authHeader,
        });
      } catch {
        // Best-effort cleanup of uncommitted edit.
      }
    }
  }
}

async function appendStepSummary(lines) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  await fs.appendFile(summaryPath, `${lines.join('\n')}\n`, 'utf8');
}

async function main() {
  const packageName = (process.env.PLAY_PACKAGE_NAME ?? 'place.mize.app').trim();
  const track = (process.env.PLAY_TRACK ?? 'internal').trim();
  const uploadOnly = process.env.PLAY_UPLOAD_ONLY === 'true';
  const dryRun = process.env.PLAY_DRY_RUN === 'true';
  const force = process.env.PLAY_FORCE === 'true';
  const changesNotSentForReview =
    process.env.PLAY_CHANGES_NOT_SENT_FOR_REVIEW === 'true';
  const releaseStatus = (
    process.env.PLAY_RELEASE_STATUS ?? (uploadOnly ? 'draft' : 'completed')
  ).trim();
  const userFraction = process.env.PLAY_USER_FRACTION;
  const releaseNotes = process.env.PLAY_RELEASE_NOTES;
  const releaseName = process.env.PLAY_RELEASE_NAME;
  const aabPath = (process.env.PLAY_AAB_PATH ?? '').trim();
  const expectedVersionCodeRaw = (process.env.PLAY_VERSION_CODE ?? '').trim();
  const expectedVersionCode = expectedVersionCodeRaw
    ? Number(expectedVersionCodeRaw)
    : undefined;

  try {
    const result = await publishToGooglePlay({
      packageName,
      track,
      releaseStatus,
      uploadOnly,
      dryRun,
      force,
      changesNotSentForReview,
      userFraction,
      releaseNotes,
      releaseName,
      aabPath,
      expectedVersionCode,
      accessToken: process.env.PLAY_ACCESS_TOKEN,
      serviceAccount: process.env.PLAY_SERVICE_ACCOUNT,
    });

    console.log(
      `Google Play ${result.action}: ${result.packageName} versionCode=${result.versionCode} -> track "${result.track}" (status=${result.releaseStatus}).`,
    );
    await appendStepSummary([
      `### Google Play Deploy (${result.action})`,
      '',
      `- **Package:** \`${result.packageName}\``,
      `- **Version Code:** \`${result.versionCode}\``,
      `- **Track:** \`${result.track}\``,
      `- **Release Status:** \`${result.releaseStatus}\``,
    ]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await appendStepSummary([
      '### Google Play Deploy Failed',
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
