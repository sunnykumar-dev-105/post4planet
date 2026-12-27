import { defineConfig, devices } from '@playwright/test';

// Tests the packaged Cloudflare Pages folder (cloud/pages/out) through a local
// stand-in server that applies the same _headers and _redirects rules.
// Build first: npm run build && node ../pages/build.mjs
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:8788', trace: 'retain-on-failure' },
  webServer: { command: 'node ../pages/serve.mjs 8788', url: 'http://localhost:8788/', reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'tablet', use: { viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: 'desktop', use: { viewport: { width: 1366, height: 900 } } },
  ],
});
