import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import type { TestInfo } from '@playwright/test';
import { test, expect, FIXTURE_TIME, settleLayout, measureOverflow } from './fixtures';
import { screens } from './screens';
import { SCHEMA_VERSION, WCAG_TAGS, measureBundle, trackColdStart, scanAccessibility, bundleRegressions, screenRegressions,
  type Baseline, type ScreenMeasurement } from './baseline-metrics';

const recording = process.env.LABELER_RECORD_BASELINE === '1';
const previous: Baseline | undefined = recording ? undefined : JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8'));
const themes = ['light', 'dark'] as const;
const desktops = [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 820, height: 900 }];
const mobiles = [{ width: 390, height: 844 }, { width: 320, height: 844 }, { width: 844, height: 390 }];
const viewportKey = ({ width, height }: { width: number; height: number }) => `${width}x${height}`;

async function attachMeasurement(info: TestInfo, value: unknown) {
  await info.attach('baseline-measurement', { body: JSON.stringify(value), contentType: 'application/json' });
}

test.beforeAll(() => {
  if (!previous) return;
  expect(previous.schemaVersion).toBe(SCHEMA_VERSION);
  expect(previous.fixtureTime).toBe(FIXTURE_TIME);
  expect(previous.wcagTags).toEqual(WCAG_TAGS);
  const expected = Object.keys(screens).flatMap(name => themes.map(theme => `${name}/${theme}`)).sort();
  expect(Object.keys(previous.screens).sort(), 'Baseline must cover the current screen/theme matrix').toEqual(expected);
});

test('production bundle sizes', async ({ browser }, info) => {
  const bundle = await measureBundle();
  expect(bundle.initial.js.files).toBeGreaterThan(0);
  expect(bundle.total.js.bytes).toBeGreaterThanOrEqual(bundle.initial.js.bytes);
  await attachMeasurement(info, { kind: 'bundle', bundle, schemaVersion: SCHEMA_VERSION, fixtureTime: FIXTURE_TIME,
    wcagTags: WCAG_TAGS, browserVersion: browser.version() });
  if (previous) expect(bundleRegressions(bundle, previous.bundle)).toEqual([]);
});

for (const [name, open] of Object.entries(screens)) for (const theme of themes) {
  const key = `${name}/${theme}`;
  test(`baseline: ${key}`, async ({ page, baseURL }, info) => {
    test.setTimeout(90_000);
    if (!baseURL) throw new Error('A local fixture baseURL is required');
    await page.emulateMedia({ colorScheme: theme });
    const tracking = trackColdStart(page, baseURL);
    await page.setViewportSize(desktops[0]);
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await settleLayout(page);
    const { timing, ...cold } = await tracking.finish();
    expect(cold.assets.js.files, 'Cold navigation must load the real production JS assets').toBeGreaterThan(0);
    const measurement: ScreenMeasurement = { cold, viewports: {}, accessibility: {} };

    async function measure(viewport: { width: number; height: number }, scan: boolean) {
      const size = viewportKey(viewport);
      await page.setViewportSize(viewport);
      await settleLayout(page);
      measurement.viewports[size] = await measureOverflow(page);
      if (scan) {
        const { measurement: accessibility, findings } = await scanAccessibility(page);
        measurement.accessibility[size] = accessibility;
        const findingsPath = info.outputPath(`axe-${size}.json`);
        await writeFile(findingsPath, JSON.stringify(findings, null, 2));
        await info.attach(`axe-${size}`, { path: findingsPath, contentType: 'application/json' });
      }
      if (!scan && !Object.values(measurement.viewports[size]).some(value => value > 0)) return;
      const path = info.outputPath(`${size}.png`);
      await page.screenshot({ path, animations: 'disabled', caret: 'hide' });
      await info.attach(size, { path, contentType: 'image/png' });
    }

    for (const viewport of desktops) await test.step(viewportKey(viewport), () => measure(viewport, viewport === desktops[0]));

    // Reopen the state at a mobile width: resizing a desktop page alone can
    // miss conditions such as initially collapsed filters and detail focus.
    await page.setViewportSize(mobiles[0]);
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const viewport of mobiles) await test.step(viewportKey(viewport), () => measure(viewport, viewport === mobiles[0]));

    await attachMeasurement(info, { kind: 'screen', key, measurement, timing });
    // After the accessibility remediation, the reference is no longer allowed
    // to normalize any confirmed WCAG findings (even when re-recording).
    for (const [viewport, scan] of Object.entries(measurement.accessibility)) {
      expect(scan.violations, `WCAG A/AA findings: ${key} at ${viewport}`).toEqual([]);
      expect(scan.incomplete.filter(rule => rule.id === 'aria-prohibited-attr'), `Unsupported ARIA: ${key} at ${viewport}`).toEqual([]);
    }
    for (const [viewport, overflow] of Object.entries(measurement.viewports)) {
      expect(overflow, `Outer horizontal overflow: ${key} at ${viewport}`).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
    }
    if (previous) expect(screenRegressions(measurement, previous.screens[key]), `Quality regressions: ${key}`).toEqual([]);
  });
}
