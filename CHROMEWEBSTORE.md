# Chrome Web Store Listing — Mize — Download Recipe

> Last Updated: 2026-12-25

## Store Listing

**Extension Name**
Mize — Download Recipe

**Short Description**
Download recipes from any webpage into Mize mise-en-place steps using on-device AI, then sync or save a file.

**Detailed Description**
Save any recipe from the web straight into your Mize cookbook—organized into clear mise-en-place steps, editable in Chrome's side panel, and synced directly to your phone or tablet without accounts or cloud storage.

Key features:
One-click recipe download from Chrome's side panel whenever you are viewing a recipe page
Automatic grouping of ingredients, procedures, equipment, yield, and active/inactive/rest times on your device
Inline editing of recipe name, source, yield, difficulty, equipment, steps, and timing before saving
Photo picker that selects clean dish photos from the page (or lets you paste, upload, or remove a photo)
Direct peer-to-peer Sync to mize.place via QR code or pairing code, plus offline .mizerecipe file export

How to use it:
1. Open any recipe webpage in Chrome and click the Mize toolbar icon to open the side panel.
2. Click Download Recipe to extract and organize the recipe on your device.
3. Review or tweak any fields, pick a dish photo, and click Sync to send it to Mize or .mizerecipe to download the file.

Privacy:
Recipe parsing happens locally on your device using Chrome's built-in AI. Your recipes and browsing history are never sent to a Mize server. Sync transfers the single recipe directly between your browser and your device over an encrypted peer-to-peer connection.

**Category**
Productivity

**Single Purpose**
Extract a recipe from the current webpage, organize it into mise-en-place steps on-device, and send it to Mize via Sync or a `.mizerecipe` file.

**Primary Language**
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `dist-extension/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 (24-bit PNG) | ✅ Ready | `store-assets/screenshot-1-editor-1280x800.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 (24-bit PNG) | ✅ Ready | `store-assets/screenshot-2-photo-and-steps-1280x800.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 (24-bit PNG) | ✅ Ready | `store-assets/screenshot-3-steps-1280x800.png` |
| Screenshot 4 [RECOMMENDED] | 1280×800 (24-bit PNG) | ✅ Ready | `store-assets/screenshot-4-sync-1280x800.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 (24-bit PNG) | ✅ Ready | `store-assets/promo-small-440x280.png` |
| Marquee Promo Tile | 1400×560 (24-bit PNG) | ✅ Ready | `store-assets/promo-marquee-1400x560.png` |

### Screenshot Notes
- `screenshot-1-editor-1280x800.png`: Recipe webpage alongside the Mize side panel showing the parsed recipe metadata card (`RecipeMetaForm`) and sticky `Sync` / `.mizerecipe` export bar.
- `screenshot-2-photo-and-steps-1280x800.png`: Dish photo selector (`RecipePhotoPanel` with candidate pager and Paste/Replace/Remove controls) transitioning into the first mise-en-place step.
- `screenshot-3-steps-1280x800.png`: Full grouped mise-en-place step card (`GroupEditor`) with ingredients, procedure, and Active / Inactive / Rest timing strip.
- `screenshot-4-sync-1280x800.png`: Peer-to-peer `Sync` dialog with pairing code and QR code ready to scan from `mize.place`.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `sidePanel` | permissions | Displays the Download Recipe side panel alongside the recipe webpage so users can review, edit, and sync a recipe without leaving the page. |
| `scripting` | permissions | Injects a self-contained, bundled recipe extractor script (`content-extract.js`) into the active tab strictly on-demand when the user clicks Download Recipe. No scripts are injected automatically on page load and no remote code is executed. |
| `http://*/*`, `https://*/*` | host_permissions | Recipes are published across thousands of independent food blogs, publishers, and image CDNs with no fixed domain list. Because users trigger extraction from the persistent Chrome Side Panel—and may switch between recipe tabs while it stays open—`activeTab` does not grant access to the active tab or third-party image CDNs. HTTP/HTTPS host permissions are used solely on explicit user action to read the active webpage's URL and recipe content and fetch the selected dish photo (without cookies/credentials) to bundle into the exported recipe. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

- Recipe parsing runs locally on the user's device; no telemetry, analytics, or account data is collected.
- During user-initiated Sync, only the single recipe the user chose to send is transmitted end-to-end encrypted via WebRTC peer-to-peer to the user's own `mize.place` session (using ephemeral signaling relay credentials to establish the peer connection).
- The extension stores no persistent browsing history or personal data in Chrome storage.

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED before first store submission]
Host a live privacy policy page (for example at `https://mize.place/privacy`) before submitting the first release.

## CI/CD Setup (Chrome Web Store API v2)

Deployment runs via [`.github/workflows/chrome-web-store.yml`](.github/workflows/chrome-web-store.yml) using Chrome Web Store API v2 (`chromewebstore.googleapis.com`).

### One-Time Setup
1. **Create the initial listing manually** (Chrome Web Store API v2 cannot create brand-new items):
   - Run `pnpm build:ext && pnpm package:ext` locally to build `dist-extension-v0.1.0.zip`.
   - Upload it in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole), complete the listing and privacy tabs, and note your **Publisher ID** (Account page) and 32-character **Extension ID**.
2. **Enable Chrome Web Store API & create credentials**:
   - In Google Cloud Console, enable the **Chrome Web Store API**.
   - Create a Service Account (no GCP IAM roles needed) and grant that Service Account email access in the Chrome Web Store Developer Dashboard (**Account → API Access / Publisher Permissions**).
3. **Configure GitHub Repository Secrets & Variables**:
   - `CWS_PUBLISHER_ID` (Repository Variable or Secret): Your Chrome Web Store Publisher ID.
   - `CWS_EXTENSION_ID` (Repository Variable or Secret): Your 32-character Extension ID.
   - Choose **one** authentication method:
     - **Service Account JSON (simplest, matches Firebase Hosting setup)**: Add secret `CWS_SERVICE_ACCOUNT` containing the Service Account JSON key.
     - **Workload Identity Federation (keyless OIDC)**: Add repository variables `CWS_WIF_PROVIDER` and `CWS_SERVICE_ACCOUNT_EMAIL`.

### Release Flow
- Every PR and push to `main` runs `pnpm check:ext`, `pnpm test`, `pnpm build:ext`, `pnpm e2e:ext`, and `pnpm package:ext`, uploading the `.zip` as a workflow artifact.
- On pushes to `main` (or `ext-v*` tags / manual **Run workflow**), the deploy job checks `:fetchStatus` on Chrome Web Store:
  - If `extension/manifest.json` `version` is `<=` the version already published or in review, deployment skips cleanly (keeping `main` green for web-app-only commits).
  - When you bump `extension/manifest.json` `version` (e.g. `0.1.0` → `0.1.1`) and merge to `main`, CI uploads the new `.zip`, polls async upload completion if needed, and submits it for review automatically.

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2026-12-25 | Initial Manifest V3 side panel release with on-device recipe preparation, shared Mize editor, image deduplication, peer-to-peer Sync, and `.mizerecipe` export. | Draft |
