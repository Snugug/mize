import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import { getSplashLinkTags } from './scripts/splash-devices.mjs';

function iosSplashLinksPlugin(): Plugin {
  return {
    name: 'mize-ios-splash-links',
    transformIndexHtml(_html, ctx) {
      if (path.basename(ctx.filename) !== 'index.html') return;
      return getSplashLinkTags();
    },
  };
}

export default defineConfig({
  resolve: {
    alias: {
      $lib: path.resolve('src/lib'),
      $components: path.resolve('src/components'),
      $views: path.resolve('src/views'),
      $styles: path.resolve('src/styles'),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: process.env.MIZE_OUT_DIR || 'dist',
    rollupOptions: {
      input: {
        main: path.resolve('index.html'),
        about: path.resolve('about.html'),
        privacy: path.resolve('privacy.html'),
      },
    },
  },
  plugins: [
    svelte(),
    iosSplashLinksPlugin(),
    VitePWA({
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
        description: 'Offline-first grouped recipe book, meal switcher, and grocery planner.',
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
        globIgnores: ['og-image.png', 'splash/**'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/(?:about|privacy)(?:\/|\.html)?$/],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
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
  ],
});
