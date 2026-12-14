/**
 * End-to-end tests of the website (npm run test:e2e): real server, real browsers, fake
 * YouTube player (test/e2e/fake-youtube.ts). The server is built and started on port 3102,
 * next to production (3000), with an empty media folder.
 *
 * Screenshots are compared with the ones in test/e2e/__screenshots__, taken on this VM
 * (Linux ARM): fonts render differently elsewhere. After an intended UI change, review
 * the new images and update them with `npm run test:e2e -- --update-snapshots`.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = 3102;
export const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: 'test/e2e',
  snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{testFilePath}/{arg}{ext}',
  outputDir: 'dist/e2e-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  expect: {
    // Strict: a changed word must fail. Same machine, same fonts: renders are pixel-stable.
    toHaveScreenshot: { animations: 'disabled', caret: 'hide', maxDiffPixels: 0 },
  },
  use: {
    baseURL: BASE_URL,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    colorScheme: 'dark',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'pc-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'pc-firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } } },
    { name: 'pc-webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } } },
    { name: 'iphone', use: { ...devices['iPhone 15'] } },
    { name: 'android', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'node dist/server/main.js',
    url: `${BASE_URL}/healthz`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      MEDIA_DIR: 'test/e2e/media',
      RESOLVE_TITLES: '0',
      CREATE_BURST: '1000',
    },
  },
});
