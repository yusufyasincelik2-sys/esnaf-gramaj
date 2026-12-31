import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import packageInfo from './package.json' with { type: 'json' };

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(`${packageInfo.version} (${new Date().toISOString().slice(0, 10)})`),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/dexie')) {
            return 'vendor-dexie';
          }
          return undefined;
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'icons.svg', 'pwa-192x192.png', 'pwa-512x512.png'],
      workbox: {
        cleanupOutdatedCaches: true,
        ignoreURLParametersMatching: [/^tab$/],
      },
      manifest: {
        id: '/',
        scope: '/',
        name: 'Gramaj Hesap — Esnaf Satış',
        short_name: 'Gramaj Hesap',
        description: 'Esnaf için ürün, gramaj ve hızlı satış hesaplama uygulaması',
        theme_color: '#1f6f43',
        background_color: '#f6f7f4',
        display: 'standalone',
        lang: 'tr',
        start_url: '/?tab=sale',
        shortcuts: [
          {
            name: 'Yeni Satış',
            short_name: 'Satış',
            url: '/?tab=sale',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Rapor & Geçmiş',
            short_name: 'Rapor',
            url: '/?tab=sales',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Ürünler & Fiyat Listesi',
            short_name: 'Ürünler',
            url: '/?tab=products',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
});
