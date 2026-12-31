# Mize Android (`place.mize.app`)

Zero-wrapper native Kotlin Android shell for Mize built directly on Android `WebView`, `WebViewAssetLoader`, `@JavascriptInterface`, SQLite, AndroidKeyStore, CameraX, OkHttp, Chrome Custom Tabs, and ML Kit (Document Scanner, Text Recognition, Barcode Scanning, and GenAI Prompt API / Gemini Nano).

## Prerequisites

- JDK 17+ (JDK 21 supported)
- Android SDK `compileSdk = 35` (`minSdk = 26`, `targetSdk = 35`)
- Node / `pnpm` in the repository root to build bundled web and extractor assets

## Building Bundled Web & Extractor Assets

From the repository root:

```bash
pnpm build:android-web
pnpm build:share-extractor
```

This populates:
- `apps/android/app/src/main/assets/web/` (offline web app bundle)
- `apps/android/app/src/main/assets/extractors/share-extractor.js` (DOM recipe extractor for `AuthenticatedCaptureActivity`)

## Optional Configuration (`apps/android/local.properties` or `-P` Gradle properties)

| Property | Purpose | Default |
|---|---|---|
| `MIZE_GOOGLE_CLIENT_ID` | Android OAuth 2.0 Client ID for persistent Google Drive AppData sync (PKCE) | `""` (unconfigured) |
| `MIZE_GOOGLE_REDIRECT_SCHEME` | Custom URL scheme registered for `OAuthRedirectActivity` (`<scheme>://oauth2redirect`) | `place.mize.app` |
| `MIZE_FLAG_OVERRIDES_JSON` | Optional JSON object of runtime feature flag overrides exposed via `app.getCapabilities` | `""` |

Example `apps/android/local.properties`:

```properties
sdk.dir=/path/to/android-sdk
MIZE_GOOGLE_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com
MIZE_GOOGLE_REDIRECT_SCHEME=com.googleusercontent.apps.1234567890-abcdef
```

## Build & Test

From `apps/android/`:

```bash
gradle assembleDebug
gradle testDebugUnitTest
```

## Architecture

- `MainActivity.kt` — Offline `WebView` + `WebViewAssetLoader` (`https://appassets.androidplatform.net/` with SPA fallback), Chrome Custom Tabs external links, 250 ms `app.backPressed` / `app.backHandled` handshake, deep link & file-open routing.
- `bridge/BridgeModels.kt`, `bridge/MizeAndroidBridge.kt` — Complete JSON-RPC router implementing all 53 bridge methods, 19 `NativeErrorCode` values, and 4 push events (`native:handoff`, `app.deepLink`, `app.backPressed`, `llm:downloadProgress`).
- `storage/MizeDatabaseHelper.kt`, `storage/MizeRepository.kt`, `storage/RecipeHistoryMerger.kt`, `storage/ImageFileStore.kt`, `storage/SecretStore.kt` — Direct SQLite (`WAL`, `user_version = 1`), atomic disk image storage (`filesDir/mize/images/`), and `EncryptedSharedPreferences` backed by `AndroidKeyStore`.
- `ai/NativeLlmService.kt` — ML Kit GenAI Prompt API (Gemini Nano via AICore) for on-device text generation and model download progress.
- `scanner/DocumentScannerService.kt` — ML Kit Document Scanner + ML Kit Text Recognition OCR.
- `auth/GoogleDriveAuthService.kt`, `auth/OAuthRedirectActivity.kt` — OAuth 2.0 Authorization Code + PKCE (`S256`) via Chrome Custom Tabs with silent refresh token persistence.
- `network/NativeNetworkService.kt`, `network/AuthenticatedCaptureActivity.kt` — CORS-free OkHttp fetching and persistent-cookie WebView recipe capture.
- `features/` — `WakeLockService`, `FileShareService` (`FileProvider`), `QrScannerActivity` (CameraX + ML Kit Barcode), `HandoffQueue`, `ShareReceiverActivity`, `QrCodeParser`, `DeepLinkParser`.
