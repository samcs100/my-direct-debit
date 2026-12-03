import { defineConfig } from '@playwright/test';

const PORT = 4310;
// Runs the production build: the API serves the built web app, with the scripted mock model and demo features on.
// Build first: npm run build (root). PW_CHROMIUM_PATH lets a preinstalled Chromium be used instead of a download.
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  webServer: {
    command: 'node ../api/dist/main.js',
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
    env: {
      HOST: '127.0.0.1', PORT: String(PORT), LOG_LEVEL: 'warn', WEB_DIST_DIR: 'dist',
      MODEL_PROVIDER: 'mock', ALLOW_CLOCK_OVERRIDE: 'true', DEMO_FEATURES: 'true',
    },
  },
});
