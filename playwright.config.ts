import { defineConfig } from '@playwright/test';

const port = Number(process.env.LABELER_UI_TEST_PORT ?? 5193);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/ui-quality',
  testMatch: '**/*.spec.ts',
  // The synthetic API is reset before every test; do not share it across workers.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  outputDir: 'output/playwright/results',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'output/playwright/report', open: 'never' }],
    ['json', { outputFile: 'output/playwright/results.json' }]
  ],
  use: {
    baseURL,
    browserName: 'chromium',
    viewport: { width: 1440, height: 900 },
    locale: 'ru-RU',
    timezoneId: 'UTC',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    acceptDownloads: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: 'node tests/release-smoke.mjs --preview',
    url: `${baseURL}/__smoke/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      LABELER_SMOKE_PORT: String(port),
      LABELER_SMOKE_TIME: '2026-06-01T12:00:00.000Z'
    }
  }
});
