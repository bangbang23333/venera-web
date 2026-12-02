import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 子路径可配置：构建期通过 VITE_BASE_PATH 注入（默认 /reader/ ）。
 * 构建产物会把 base 写进 dist/base-path.txt，服务端启动时据此自检。
 */
const base = (() => {
  const raw = process.env.VITE_BASE_PATH || '/reader/';
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withSlash.endsWith('/') ? withSlash : `${withSlash}/`;
})();

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string };

export default defineConfig({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    {
      // 构建产物携带 base，供服务端启动自检（base 不一致会白屏）
      name: 'vw-write-base-path',
      apply: 'build',
      closeBundle() {
        const dir = resolve(__dirname, 'dist');
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, 'base-path.txt'), base, 'utf8');
      },
    },
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: base,
        name: 'Venera Web',
        short_name: 'Venera',
        description: '自托管漫画阅读器：本地漫画 + Venera JS 源',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b0c10',
        theme_color: '#0b0c10',
        lang: 'zh-CN',
        icons: [
          { src: `${base}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${base}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${base}icons/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [/\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            // 封面/缩略图：弱缓存，离线时可用已看过的封面
            urlPattern: /\/api\/media\/(image|local\/\d+\/cover)/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'vw-covers',
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 14 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      [`${base}api`]: { target: 'http://127.0.0.1:3000', changeOrigin: false },
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
});
