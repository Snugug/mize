# Mize for iOS

Zero-wrapper native Swift iOS app (`app.mize.ios`) and Safari/System Share Extension (`app.mize.ios.share-extension`) hosting Mize's offline Vite bundle over `mize-app://app/` with native SQLite3 storage, Keychain secrets, Vision document scanning + OCR, Apple Foundation Models on-device AI (`iOS 26+`), persistent Google Drive PKCE OAuth, and authenticated recipe capture.

## Prerequisites

- **macOS** with **Xcode 16+** (Xcode 26+ SDK enables Apple `FoundationModels` on-device AI; older SDKs compile cleanly with graceful `'unavailable'` fallback).
- **Node.js 22+** and **pnpm** (from the repository root).
- **[XcodeGen](https://github.com/yonaskolb/XcodeGen)**:
  ```bash
  brew install xcodegen
  ```

## 1. Build Web Assets & Share Extractor

From the repository root, build the iOS web bundle (`apps/ios/Mize/WebBundle/`) and the standalone recipe DOM extractor (`apps/ios/MizeShareExtension/Resources/share-extractor.js`):

```bash
pnpm install
pnpm build:ios-web && pnpm build:share-extractor
```

> **Note:** Both `apps/ios/Mize/WebBundle/*` (except `.gitkeep`) and `apps/ios/MizeShareExtension/Resources/share-extractor.js` are build outputs and are gitignored. Re-run the command above whenever `packages/core` or `apps/web` changes.

## 2. Generate the Xcode Project

```bash
cd apps/ios
xcodegen generate
open Mize.xcodeproj
```

## 3. Configure Signing & Capabilities in Xcode

In `Mize.xcodeproj`, set your Apple Developer Team on **both** targets (`Mize` and `MizeShareExtension`):

1. **Signing & Capabilities -> Team**: select your Apple Developer Team (or set `DEVELOPMENT_TEAM` in a local `.xcconfig` override).
2. **App Group**: verify `group.app.mize.shared` is enabled on both `Mize` and `MizeShareExtension` (required for Share Extension handoffs and shared SQLite/image storage).
3. **Associated Domains**: `applinks:mize.place` is configured in `Mize/Mize.entitlements` (Universal Links require an `apple-app-site-association` file hosted at `https://mize.place/.well-known/apple-app-site-association`).

## 4. Configure Google Drive Sync (Optional)

To enable persistent Google Drive OAuth (`drive.appdata` scope via `ASWebAuthenticationSession` + PKCE):

1. In Google Cloud Console, create an **OAuth 2.0 Client ID** of type **iOS** with bundle ID `app.mize.ios`.
2. Note the **Client ID** (e.g., `1234567890-abcdef.apps.googleusercontent.com`) and its **iOS URL scheme / Reversed Client ID** (e.g., `com.googleusercontent.apps.1234567890-abcdef`).
3. Set the following build settings on the `Mize` target (or in `project.yml` / local `.xcconfig`):
   - `MIZE_GOOGLE_CLIENT_ID = <your-ios-client-id>`
   - `MIZE_GOOGLE_REDIRECT_SCHEME = <your-reversed-client-id>`

If left unconfigured, `auth.driveStatus` reports `{ configured: false, signedIn: false }` and the rest of the app operates fully offline.

## 5. Runtime Feature Flag Overrides (Optional)

You can disable individual native capabilities at runtime via the `MizeFlagOverrides` dictionary in `apps/ios/Mize/Info.plist` (e.g. `nativeLlm: false`, `nativeDriveAuth: false`, `nativeOcrScanner: false`). Overrides are exposed to the web layer via `app.getCapabilities` and can only disable flags that are enabled in the build.

## Architecture Overview

| Directory | Responsibility |
|---|---|
| `Mize/WebView/` | `BundleSchemeHandler` (`mize-app://app/` + SPA fallback) & `MizeWebViewContainer` (`WKWebView`, 50 MB `URLCache`, `SFSafariViewController` external links) |
| `Mize/Bridge/` | `BridgeTypes` (19 error codes, 53 RPC methods, 4 push events, safe JSON serializer) & `BridgeRouter` (`mizeBridge` handler) |
| `Mize/Storage/` | `StoragePaths` (App Group container), `SQLiteDatabase` (WAL SQLite3 + exact LWW `mergeArchive` & `pruneOrphanImages`), `ImageFileStore` (content-addressed disk images), `KeychainStore` (`app.mize.secrets` & `app.mize.oauth.gdrive`), `RecipeHistoryMerger` |
| `Mize/AI/` | `NativeLLMService` (`FoundationModels` on iOS 26+ with `DynamicGenerationSchema` guided generation + pre-iOS 26 fallback) |
| `Mize/Scanner/` | `DocumentScannerService` (`VNDocumentCameraViewController` + `VNRecognizeTextRequest` reading-order OCR) |
| `Mize/Auth/` | `GoogleDriveAuthService` (OAuth 2.0 Authorization Code + PKCE S256, Keychain refresh token, silent refresh) |
| `Mize/Network/` | `CaptureWebDataStore` (isolated persistent `WKWebsiteDataStore`), `NativeNetworkService` (`net.fetchUrl`, cookie-aware `net.fetchImage`), `AuthenticatedCaptureSheet` (modal login + `share-extractor.js` capture) |
| `Mize/Features/` | `WakeLockService`, `FileShareService`, `QRScannerSheet`, `HandoffQueue`, `AppCapabilities` |
| `MizeShareExtension/` | `ShareViewController` handling Safari preprocessed pages, URLs, text, images (up to 6), and `.mizerecipe`/`.recipebook` files |
