import { defineConfig, devices } from "@playwright/test";

// Starts the Django API (seeded sample workspace) and the Vite dev server unless they are already running.
const py = process.platform === "win32" ? "..\\.venv\\Scripts\\python" : "../.venv/bin/python";
export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  timeout: 60_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: "http://127.0.0.1:5173", trace: "retain-on-failure", reducedMotion: "reduce" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, grepInvert: /@mobile/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: `cd ../backend && ${py} manage.py migrate --noinput && ${py} manage.py seed_demo && ${py} manage.py runserver 127.0.0.1:8000 --noreload`,
      url: "http://127.0.0.1:8000/api/health/",
      reuseExistingServer: true,
      timeout: 180_000,
      env: { DJANGO_DEBUG: "1" },
    },
    { command: "npx vite --host 127.0.0.1 --port 5173", url: "http://127.0.0.1:5173", reuseExistingServer: true, timeout: 60_000 },
  ],
});
