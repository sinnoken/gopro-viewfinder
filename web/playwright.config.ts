import { defineConfig } from '@playwright/test';

const PORT = 4173;
const SUBPATH_PORT = 4175;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  reporter: [['list']],
  timeout: 30_000,
  use: {
    baseURL: `http://localhost:${PORT}/`,
    // System Chrome; no browser download.
    launchOptions: { executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' },
    locale: 'zh-TW',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'laptop', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      // Tests run against the production builds, including the single-file one.
      command: `npm run build && npm run build:single && npx vite preview --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // The same dist/ again, under a sub-path, for the install and offline tests.
      command: `node tests/e2e/static-server.mjs ${SUBPATH_PORT} /field/kit/`,
      port: SUBPATH_PORT,
      reuseExistingServer: false,
    },
  ],
});
