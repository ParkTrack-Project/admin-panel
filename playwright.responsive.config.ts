import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Keep the recorded quality baseline reproducible in Chromium. The same
// responsive assertions run separately in the two additional browser engines.
export default defineConfig({
  ...base,
  testMatch: ['**/responsive.spec.ts', '**/keyboard-geometry.spec.ts', '**/storage-artifacts.spec.ts'],
  projects: [
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', testMatch: ['**/responsive.spec.ts', '**/responsive-mobile.spec.ts', '**/keyboard-geometry.spec.ts', '**/storage-artifacts.spec.ts'], use: { browserName: 'webkit' } },
  ],
  outputDir: 'output/playwright/cross-browser/results',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'output/playwright/cross-browser/report', open: 'never' }],
    ['json', { outputFile: 'output/playwright/cross-browser/results.json' }],
  ],
});
