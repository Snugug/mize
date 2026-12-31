import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import {
  CORE_FONTS_DIR,
  createViteFeatureDefines,
  resolveFeatureFlags,
  resolveTarget,
  type MizeTarget,
} from '../../scripts/feature-flags.mjs';
import { getSplashLinkTags } from '../../scripts/splash-devices.mjs';

const WEB_ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(WEB_ROOT, '../..');
const CORE_ROOT = path.resolve(REPO_ROOT, 'packages/core');
const CORE_SRC = path.resolve(CORE_ROOT, 'src');

const VIRTUAL_FONTS_ID = 'virtual:mize-fonts.css';
const RESOLVED_VIRTUAL_FONTS_ID = `\0${VIRTUAL_FONTS_ID}`;

const TYPEKIT_LINK_RE =
  /^[ \t]*<link\b[^>]*href="https:\/\/(?:use|p)\.typekit\.net(?:\/[^"]*)?"[^>]*\/?>[ \t]*\r?\n?/gim;

const SELF_HOSTED_FONT_SPECS = [
  {
    family: 'grante',
    file: 'grante-800.woff2',
    format: 'woff2',
    weight: '800',
  },
  {
    family: 'krete',
    file: 'krete-700.woff2',
    format: 'woff2',
    weight: '700',
  },
  {
    family: 'abacaxi-latin-variable',
    file: 'abacaxi-latin-variable.woff2',
    format: 'woff2-variations',
    weight: '100 900',
  },
] as const;

function buildSelfHostedFontsCss(): string {
  const blocks: string[] = [];
  for (const spec of SELF_HOSTED_FONT_SPECS) {
    const absPath = path.join(CORE_FONTS_DIR, spec.file);
    if (!fs.existsSync(absPath)) continue;
    const urlPath = absPath.split(path.sep).join('/');
    blocks.push(
      `@font-face {\n  font-family: '${spec.family}';\n  src: url('${urlPath}') format('${spec.format}');\n  font-weight: ${spec.weight};\n  font-style: normal;\n  font-display: swap;\n}`,
    );
  }
  return blocks.length > 0
    ? `${blocks.join('\n\n')}\n`
    : '/* Self-hosted fonts enabled; place licensed WOFF2 files in packages/core/fonts/ */\n';
}

function selfHostedFontsPlugin(enabled: boolean): Plugin {
  return {
    name: 'mize-self-hosted-fonts',
    resolveId(id) {
      if (id === VIRTUAL_FONTS_ID) {
        return RESOLVED_VIRTUAL_FONTS_ID;
      }
      return null;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_FONTS_ID) return null;
      if (!enabled) {
        return '/* Adobe Fonts active */\n';
      }
      return buildSelfHostedFontsCss();
    },
    transformIndexHtml(html) {
      if (!enabled) return html;
      return html.replace(TYPEKIT_LINK_RE, '');
    },
  };
}

function iosSplashLinksPlugin(): Plugin {
  return {
    name: 'mize-ios-splash-links',
    transformIndexHtml(_html, ctx) {
      if (path.basename(ctx.filename) !== 'index.html') return;
      return getSplashLinkTags();
    },
  };
}

function cleanStaticPagesPlugin(): Plugin {
  const rewriteStatic = (
    req: { url?: string },
    _res: unknown,
    next: () => void,
  ): void => {
    if (req.url) {
      const [pathname, query] = req.url.split('?', 2);
      if (/^\/(?:about|privacy)\/?$/i.test(pathname)) {
        const clean = pathname.replace(/\/+$/, '').toLowerCase();
        req.url = `${clean}.html${query ? `?${query}` : ''}`;
      }
    }
    next();
  };
  return {
    name: 'mize-clean-static-pages',
    configureServer(server) {
      server.middlewares.use(rewriteStatic);
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewriteStatic);
    },
  };
}

function nativeBundleCleanupPlugin(target: MizeTarget, outDir: string): Plugin {
  return {
    name: 'mize-native-bundle-cleanup',
    apply: 'build',
    closeBundle() {
      if (target !== 'ios' && target !== 'android') return;
      for (const webOnly of ['splash', 'og-image.png', 'robots.txt', 'sitemap.xml']) {
        fs.rmSync(path.join(outDir, webOnly), { recursive: true, force: true });
      }
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, '.gitkeep'), '');
    },
  };
}

function resolveOutDir(target: MizeTarget): string {
  if (process.env.MIZE_OUT_DIR) {
    return path.resolve(REPO_ROOT, process.env.MIZE_OUT_DIR);
  }
  if (target === 'ios') {
    return path.resolve(REPO_ROOT, 'apps/ios/Mize/WebBundle');
  }
  if (target === 'android') {
    return path.resolve(REPO_ROOT, 'apps/android/app/src/main/assets/web');
  }
  return path.resolve(REPO_ROOT, 'dist');
}

function resolveBase(target: MizeTarget): string {
  if (process.env.MIZE_BASE) return process.env.MIZE_BASE;
  return target === 'web' ? '/' : './';
}

export default defineConfig(() => {
  const target = resolveTarget(undefined, process.env);
  const features = resolveFeatureFlags(target, process.env);
  const outDir = resolveOutDir(target);
  const isWeb = target === 'web';

  const plugins: Plugin[] = [
    svelte({ configFile: path.resolve(REPO_ROOT, 'svelte.config.js') }),
    selfHostedFontsPlugin(features.selfHostedFonts),
  ];

  if (isWeb) {
    plugins.push(iosSplashLinksPlugin(), cleanStaticPagesPlugin());
  } else {
    plugins.push(nativeBundleCleanupPlugin(target, outDir));
  }

  if (features.serviceWorker) {
    plugins.push(
      ...VitePWA({
        registerType: 'prompt',
        injectRegister: null,
        includeAssets: [
          'icons/icon.svg',
          'icons/icon-192.png',
          'icons/icon-512.png',
          'icons/apple-touch-icon.png',
        ],
        manifest: {
          id: '/',
          name: 'Mize',
          short_name: 'Mize',
          description:
            'Offline-first grouped recipe book, meal switcher, and grocery planner.',
          theme_color: '#24150b',
          background_color: '#efe0c6',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/icons/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: '/icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
          globIgnores: ['og-image.png', 'splash/**', 'robots.txt', 'sitemap.xml'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [
            /^\/(?:about|privacy)(?:\/|\.html)?$/i,
            /^\/(?:robots\.txt|sitemap\.xml)$/i,
          ],
          cleanupOutdatedCaches: true,
          runtimeCaching: features.selfHostedFonts
            ? []
            : [
                {
                  urlPattern: /^https:\/\/(?:use|p)\.typekit\.net\/.*/i,
                  handler: 'StaleWhileRevalidate',
                  options: {
                    cacheName: 'typekit-fonts',
                    expiration: {
                      maxEntries: 60,
                      maxAgeSeconds: 60 * 60 * 24 * 30,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
              ],
        },
      }),
    );
  }

  return {
    root: WEB_ROOT,
    base: resolveBase(target),
    publicDir: path.resolve(WEB_ROOT, 'public'),
    define: createViteFeatureDefines(target, process.env),
    resolve: {
      alias: {
        '@mize/core': path.resolve(CORE_SRC, 'index.ts'),
        $lib: path.resolve(CORE_SRC, 'lib'),
        $components: path.resolve(CORE_SRC, 'components'),
        $styles: path.resolve(CORE_SRC, 'styles'),
        $views: path.resolve(WEB_ROOT, 'src/views'),
      },
    },
    worker: {
      format: 'es',
    },
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: {
        input: isWeb
          ? {
              main: path.resolve(WEB_ROOT, 'index.html'),
              about: path.resolve(WEB_ROOT, 'about.html'),
              privacy: path.resolve(WEB_ROOT, 'privacy.html'),
            }
          : {
              main: path.resolve(WEB_ROOT, 'index.html'),
            },
      },
    },
    plugins,
  };
});
