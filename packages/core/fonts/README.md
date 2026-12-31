# Self-Hosted Fonts (Optional Licensed Drop-In)

By default, Mize loads its locked typography from Adobe Fonts (`https://use.typekit.net/dlq0wem.css`).
To bundle fonts directly inside the web PWA or native iOS/Android app bundles for 100% offline,
zero-CDN typography, drop your licensed WOFF2 font files into this directory using the exact
filenames below:

| Font Family | CSS Token (`tokens.css`) | Foundry | Expected Filename | Weight / Style |
| --- | --- | --- | --- | --- |
| **Grante** | `--font-wordmark: 'grante'` | PintassilgoPrints | `grante-800.woff2` | `800`, normal |
| **Krete** | `--font-title: 'krete'` | BluHead Studio | `krete-700.woff2` | `700`, normal |
| **Abacaxi Latin Variable** | `--font-body: 'abacaxi-latin-variable'` | Universal Thirst | `abacaxi-latin-variable.woff2` | `100 900` (variable, uses `300`/`500`), normal |

## How Build-Time Switching Works

1. When any licensed font file (`.woff2`, `.woff`, `.ttf`, `.otf`) is present in `packages/core/fonts/`
   — or when `MIZE_SELF_HOSTED_FONTS=1` / `MIZE_FLAG_SELF_HOSTED_FONTS=1` is set at build time —
   the `selfHostedFonts` compile-time feature flag turns `true` for `web`, `ios`, and `android` targets.
2. The Vite HTML plugin strips the Adobe Fonts (`use.typekit.net` / `p.typekit.net`) `<link>` tags
   and bundles the `@font-face` rules from `packages/core/src/styles/self-hosted-fonts.css` directly
   into the build output.
3. To force Adobe Fonts even when font files exist locally, pass `MIZE_SELF_HOSTED_FONTS=0` or
   `MIZE_FLAG_SELF_HOSTED_FONTS=0`.

> **Licensing note:** Commercial font binaries are **not** committed to this repository. Ensure you
> hold the appropriate web/app embedding license from each foundry before bundling font files in
> distributed builds.
