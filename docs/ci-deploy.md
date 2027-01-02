# CI & Store Deployment Reference

Mize uses three GitHub Actions workflows for automated verification, preview hosting, and independent multi-store publishing:

- **`.github/workflows/ci.yml`** — Runs on pull requests, pushes to `main`, and manual dispatch.
  - `test`: Unit & integration tests (`pnpm test`).
  - `build_web`: Type checking (`pnpm check`) and Web PWA production build (`dist` -> `web-dist` artifact).
  - `verify_native_bundles`: Builds `ios-web`, `android-web`, and `share-extractor.js` and asserts zero BYOK Gemini, GIS, Service Worker, symlink, or `.map` leaks (`scripts/verify-native-bundles.mjs`).
  - `build_extension`: Type-checks, builds, runs Playwright E2E, packages `.zip`, validates the zip filename, and emits `extension-metadata.json` (`chrome-extension` artifact).
  - `android`: Builds `android-web` + `share-extractor.js`, verifies DCE, runs `gradle testDebugUnitTest assembleDebug` on JDK 17 (zero signing secrets).
  - `android_sign` (`main`-only, `environment: android-signing`): Runs after `android` passes on `refs/heads/main`, signs release `.aab` via `scripts/android-release.init.gradle` (fail-closed on partial env), verifies the signature with `jarsigner -verify -strict`, shreds the temporary keystore in `if: always()`, and emits `android-metadata.json` (`android-release` artifact).
  - `ios`: Runs on `macos-15`, builds `ios-web` + `share-extractor.js`, verifies DCE, installs SHA-256 verified `XcodeGen 2.49.1`, generates `Mize.xcodeproj`, and runs simulator build verification (zero signing secrets).
  - `ios_sign` (`main`-only, `environment: ios-signing`): Runs after `ios` passes on `refs/heads/main`, installs SHA-256 verified `XcodeGen 2.49.1`, imports cert/profiles into a hardened ephemeral keychain (masked password, no `-A`, immediate zero-overwrite deletion of `dist.p12`, strict UUID & `xcconfig` validation), archives & exports a signed `.ipa`, deletes keychain/profiles in `if: always()`, and emits `ios-metadata.json` (`ios-release` artifact).
- **`.github/workflows/deploy-preview.yml`** — Deploys Firebase Hosting PR previews for same-repository pull requests after `CI` succeeds. Checks out only `firebase.json` and `.firebaserc` from `main` (never PR `head_sha`), asserts no `predeploy`/`postdeploy` hooks or `.npmrc` exist, pins `firebaseToolsVersion`, and uses the `firebase-preview` environment.
- **`.github/workflows/deploy.yml`** — Runs after `CI` succeeds on `main` or via `workflow_dispatch` (locked to `refs/heads/main`) with independent targets:
  - `all`, `firebase`, `chrome-web-store`, `google-play`, `app-store`
  - Inputs: `ci_run_id`, `target`, `android_track` (`internal`/`alpha`/`beta`/`production`), `upload_only`, `publish_type` (Chrome Web Store), `force`.
  - Always checks out `main` (not historical `head_sha`) for deploy scripts and `firebase.json`, cross-checks `meta.sha === HEAD_SHA`, validates all version/build outputs against strict regexes, and verifies artifacts are non-symlink regular files.

## GitHub Environments

Configure the following GitHub Environments with **Deployment branch policy: Selected branches -> `main` only** (except `firebase-preview`), and scope all secrets to their respective environment instead of repository-wide secrets:

| Environment | Used By Job | Branch Policy | Purpose |
|---|---|---|---|
| `firebase-preview` | `deploy-preview.yml` -> `deploy_preview` | `main` | Scopes dedicated preview-only Firebase Hosting service account |
| `firebase` | `deploy.yml` -> `deploy_firebase` | `main` | Scopes production Firebase Hosting service account |
| `chrome-web-store` | `deploy.yml` -> `deploy_chrome_web_store` | `main` | Scopes Chrome Web Store API v2 credentials |
| `android-signing` | `ci.yml` -> `android_sign` | `main` | Isolates Android upload keystore & passwords from PR/test jobs |
| `ios-signing` | `ci.yml` -> `ios_sign` | `main` | Isolates Apple Distribution `.p12` cert & provisioning profiles from PR/test jobs |
| `google-play` | `deploy.yml` -> `deploy_google_play` | `main` | Scopes Google Play Developer API v3 credentials |
| `app-store` | `deploy.yml` -> `deploy_app_store` | `main` | Scopes App Store Connect API `.p8` key & IDs |

## Required Secrets & Variables

### Web PWA — PR Previews (`firebase-preview` environment)
| Type | Name | Required | Description |
|---|---|---|---|
| Secret | `FIREBASE_SERVICE_ACCOUNT_PREVIEW` | Strongly recommended | Dedicated preview-only Firebase service account scoped to preview channels (or a separate preview Firebase project). Falls back to `FIREBASE_SERVICE_ACCOUNT_MIZE_EN_PLACE` only if unset. |
| Variable | `FIREBASE_PREVIEW_PROJECT_ID` | Optional | Preview Firebase project ID (defaults to `mize-en-place`) |

### Web PWA — Production (`firebase` environment)
| Type | Name | Required | Description |
|---|---|---|---|
| Secret | `FIREBASE_SERVICE_ACCOUNT_MIZE_EN_PLACE` | Yes | Production Firebase Hosting deploy service account JSON |
| Variable | `VITE_GOOGLE_CLIENT_ID` | Optional (repo var) | Web Google Drive OAuth Client ID (injected only on `main`, never PRs) |

### Chrome Web Store (`chrome-web-store` environment)
| Type | Name | Required | Description |
|---|---|---|---|
| Variable / Secret | `CWS_PUBLISHER_ID` | Yes | Chrome Web Store Publisher ID |
| Variable / Secret | `CWS_EXTENSION_ID` | Yes | Chrome Web Store Item / Extension ID |
| Variable | `CWS_WIF_PROVIDER` | Recommended (OIDC) | Google Cloud Workload Identity Provider resource name |
| Variable | `CWS_SERVICE_ACCOUNT_EMAIL` | Recommended (OIDC) | Service account email for OIDC federation |
| Secret | `CWS_SERVICE_ACCOUNT` | Fallback | Service account JSON if OIDC WIF is not configured |

### Android Build Signing (`android-signing` environment) & Google Play (`google-play` environment)
| Type | Name | Required | Description |
|---|---|---|---|
| Secret | `ANDROID_KEYSTORE_BASE64` | For signed `.aab` | Base64-encoded release upload keystore (`.jks` / `.keystore`) |
| Secret | `ANDROID_KEYSTORE_PASSWORD` | For signed `.aab` | Keystore store password |
| Secret | `ANDROID_KEY_ALIAS` | For signed `.aab` | Key alias inside the keystore |
| Secret | `ANDROID_KEY_PASSWORD` | For signed `.aab` | Key password for the alias |
| Variable | `ANDROID_GOOGLE_CLIENT_ID` | Optional | Android OAuth 2.0 Client ID for Google Drive PKCE sync |
| Variable | `ANDROID_GOOGLE_REDIRECT_SCHEME` | Optional | Redirect URL scheme (defaults to `place.mize.app`) |
| Variable | `ANDROID_BUILD_OFFSET` | Optional | Non-negative integer offset added to git commit count for `versionCode` |
| Variable | `PLAY_PACKAGE_NAME` | Optional | Android application ID (defaults to `place.mize.app`) |
| Variable | `PLAY_WIF_PROVIDER` | Recommended (OIDC) | Google Cloud Workload Identity Provider for Play Publisher API |
| Variable | `PLAY_SERVICE_ACCOUNT_EMAIL` | Recommended (OIDC) | Google Cloud service account email granted Play Console access |
| Secret | `PLAY_SERVICE_ACCOUNT` | Fallback | Google Play service account JSON if OIDC WIF is not configured |
| Variable | `PLAY_CHANGES_NOT_SENT_FOR_REVIEW` | Optional | Set to `true` if Google Play app requires `changesNotSentForReview=true` on commit |

> **Follow-up hardening note:** Once `apps/android/` commits a Gradle Wrapper (`gradlew` + `gradle-wrapper.properties` with `distributionSha256Sum`) and `gradle/verification-metadata.xml`, switch `android` and `android_sign` to validate via `gradle/actions/wrapper-validation` and invoke `./gradlew`.

### iOS Build Signing (`ios-signing` environment) & App Store Connect (`app-store` environment)
| Type | Name | Required | Description |
|---|---|---|---|
| Secret | `IOS_DIST_CERT_BASE64` | For signed `.ipa` | Base64-encoded Apple Distribution `.p12` certificate |
| Secret | `IOS_DIST_CERT_PASSWORD` | For signed `.ipa` | Password for the `.p12` certificate |
| Secret | `IOS_APP_PROVISIONING_PROFILE_BASE64` | For signed `.ipa` | Base64-encoded App Store provisioning profile for `app.mize.ios` |
| Secret | `IOS_SHARE_EXT_PROVISIONING_PROFILE_BASE64` | For signed `.ipa` | Base64-encoded App Store provisioning profile for `app.mize.ios.share-extension` |
| Variable / Secret | `IOS_TEAM_ID` | For signed `.ipa` | 10-character Apple Developer Team ID |
| Variable | `IOS_GOOGLE_CLIENT_ID` | Optional | iOS OAuth 2.0 Client ID for Google Drive PKCE sync |
| Variable | `IOS_GOOGLE_REDIRECT_SCHEME` | Optional | Reversed iOS Client ID URL scheme |
| Variable | `IOS_BUILD_OFFSET` | Optional | Non-negative integer offset added to git commit count for `CURRENT_PROJECT_VERSION` |
| Variable / Secret | `ASC_KEY_ID` | For App Store deploy | App Store Connect API Key ID |
| Variable / Secret | `ASC_ISSUER_ID` | For App Store deploy | App Store Connect Issuer ID (UUID) |
| Secret | `ASC_PRIVATE_KEY` | For App Store deploy | App Store Connect `.p8` private key (raw PEM or base64-encoded P-256 PEM) |
| Variable | `ASC_BUNDLE_ID` | Optional | iOS bundle ID (defaults to `app.mize.ios`) |
| Variable | `ASC_SUBMIT_MODE` | Optional | `upload-only`, `testflight` (default), or `app-store` |
| Variable | `ASC_BETA_GROUP_ID` | Optional | TestFlight external beta group ID to attach builds to |

## Local Verification & Publishing Commands

```bash
# Verify native web bundles & DCE locally
pnpm build:ios-web && pnpm build:android-web && pnpm build:share-extractor && pnpm verify:native-bundles

# Inspect computed monotonic mobile versions
node scripts/mobile-version.mjs

# Dry-run Google Play publish (validates edit then deletes it)
PLAY_DRY_RUN=true PLAY_AAB_PATH=path/to/app-release.aab PLAY_SERVICE_ACCOUNT='...' pnpm publish:android

# Dry-run App Store Connect credential & bundle verification
ASC_DRY_RUN=true ASC_KEY_ID=... ASC_ISSUER_ID=... ASC_PRIVATE_KEY='...' pnpm publish:ios
```
