import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';

// Served under /app/ on Cloudflare Pages, beside the static project website.
export default defineConfig({
  base: '/app/',
  resolve: { alias: { '@research': path.resolve(import.meta.dirname, '../../research') } },
  server: { port: 5182, fs: { allow: ['..', '../../research'] } },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      scope: '/app/',
      base: '/app/',
      manifest: {
        name: 'Post4Planet',
        short_name: 'Post4Planet',
        description: 'Network sustainability and service-continuity console for postal networks. Research software with a fictional demo network.',
        start_url: '/app/',
        scope: '/app/',
        display: 'standalone',
        background_color: '#f3f6f9',
        theme_color: '#13263d',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/app/index.html',
        navigateFallbackAllowlist: [/^\/app\//],
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        globIgnores: ['ocr/**'],
        runtimeCaching: [
          { urlPattern: /\/app\/ocr\//, handler: 'CacheFirst', options: { cacheName: 'ocr-engine', expiration: { maxEntries: 8 } } },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
