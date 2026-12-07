import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect, FIXTURE_TIME, button, openFixture, openLabeler, openReview, settleLayout, measureOverflow,
  type FixtureRoute } from './fixtures';
import { SCHEMA_VERSION, WCAG_TAGS, measureBundle, trackColdStart, scanAccessibility, bundleRegressions, screenRegressions,
  type Baseline, type ScreenMeasurement } from './baseline-metrics';

const recording = process.env.LABELER_RECORD_BASELINE === '1';
const previous: Baseline | undefined = recording ? undefined : JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8'));
const themes = ['light', 'dark'] as const;
const desktops = [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 820, height: 900 }];
const mobiles = [{ width: 390, height: 844 }, { width: 320, height: 844 }, { width: 844, height: 390 }];
const viewportKey = ({ width, height }: { width: number; height: number }) => `${width}x${height}`;

const route = (name: FixtureRoute) => (page: Page) => openFixture(page, name);
const anonymous = (hash: string, title: string) => async (page: Page) => {
  await page.goto(`/#/${hash}`);
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
};

async function cameraDetails(page: Page) {
  await openFixture(page, 'cameras');
  await button(page, 'Камера 2').click();
  const panel = page.getByRole('region', { name: 'Карточка камеры Камера 2' });
  await panel.getByRole('button', { name: 'Live — свежий кадр' }).click();
  await expect(panel.getByRole('img', { name: 'Кадр камеры Камера 2' })).toBeVisible();
  return panel;
}

async function selectIncorrect(page: Page) {
  await openFixture(page, 'quality');
  await button(page, 'Ошибочные распознавания').click();
  const registry = page.locator('.admin-registry');
  for (const id of ['#1000', '#999']) {
    await registry.getByRole('row').filter({ has: button(page, id) }).getByRole('checkbox').check();
  }
}

async function analyticsTab(page: Page, name: string) {
  await openFixture(page, 'analytics');
  const tab = page.getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

// Cover anonymous routes, every primary authenticated section and the states
// containing the main editing/review interactions. Map tiles are not in scope.
const screens: Record<string, (page: Page) => Promise<unknown>> = {
  login: anonymous('login', 'Вход'),
  register: anonymous('register', 'Регистрация'),
  'password-reset': anonymous('password-reset', 'Сброс пароля'),
  'password-reset-token': async page => {
    await anonymous('password-reset?reset_token=local-fixture', 'Сброс пароля')(page);
    await expect(page.getByLabel('Новый пароль', { exact: true })).toBeVisible();
  },
  dashboard: route('dashboard'),
  cameras: route('cameras'),
  'camera-detail': cameraDetails,
  'calibration-dialog': async page => {
    const panel = await cameraDetails(page);
    await panel.getByRole('button', { name: 'Редактировать камеру' }).click();
    await panel.getByText('Расширенные настройки', { exact: true }).click();
    await panel.getByRole('button', { name: 'Развернуть редактор JSON' }).click();
    await expect(page.getByRole('dialog', { name: 'Редактор калибровки' })).toBeVisible();
  },
  labeler: async page => {
    await openLabeler(page);
    const sidebar = page.getByRole('complementary', { name: 'Зоны и свойства' });
    await sidebar.getByRole('button', { name: /Зона #1/ }).click();
    await expect(sidebar.getByRole('spinbutton', { name: 'Вместимость' })).toHaveValue('10');
  },
  zones: route('zones'),
  analytics: route('analytics'),
  'analytics-infrastructure': async page => {
    await analyticsTab(page, 'Инфраструктура');
    await expect(page.getByRole('heading', { name: 'Карта зон и камер' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Камеры аналитики' }).getByRole('listitem')).toHaveCount(57);
  },
  'analytics-detections': async page => {
    await analyticsTab(page, 'Распознавания');
    await page.getByRole('combobox', { name: 'Камера для просмотра распознаваний' }).selectOption('1');
    await expect(button(page, 'Начать проверку')).toBeVisible();
  },
  'analytics-forecast': async page => {
    await analyticsTab(page, 'Прогнозирование');
    await expect(page.getByText('Выберите парковочную зону, чтобы увидеть прогноз занятости.', { exact: true })).toBeVisible();
    await expect(page.locator('.analytics-result-title').first()).toBeVisible();
  },
  quality: route('quality'),
  'incorrect-detections': async page => {
    await openFixture(page, 'quality');
    await button(page, 'Ошибочные распознавания').click();
    await expect(button(page, '#1000')).toBeVisible();
    await expect(button(page, '#999')).toBeVisible();
  },
  'detection-review': openReview,
  'detection-compare': async page => {
    await selectIncorrect(page);
    await button(page, 'Сравнить детекции').click();
    const compare = page.getByRole('region', { name: 'Сравнение распознаваний' });
    await expect(compare).toBeVisible();
    await expect(compare.locator('img')).toHaveCount(2);
  },
  'detection-lists': route('detection-lists'),
  'list-detail': route('lists'),
  'list-picker-dialog': async page => {
    await selectIncorrect(page);
    await page.getByRole('button', { name: /^В мои списки/ }).click();
    const picker = page.getByRole('dialog', { name: 'Добавить в мои списки' });
    await expect(picker.getByRole('checkbox', { name: /Проверка \(уже в списке: 2\/2\)/ })).toBeVisible();
  },
  users: route('users'),
  partners: route('partners'),
  sources: route('sources'),
  profile: route('profile'),
  'parking-zones': page => openFixture(page, 'zones', 'parking'),
  'access-denied': async page => {
    await openFixture(page, 'zones', 'parking');
    await page.goto('/#/quality');
    await expect(page.getByRole('heading', { name: 'Доступ ограничен' })).toBeVisible();
  },
  'confirm-dialog': async page => {
    await openFixture(page, 'profile');
    const menu = button(page, 'Открыть меню');
    if (await menu.isVisible()) await menu.click();
    await button(page, 'Выйти из аккаунта').click();
    await expect(page.getByRole('dialog', { name: 'Выйти из аккаунта?' })).toBeVisible();
  }
};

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
    if (previous) expect(screenRegressions(measurement, previous.screens[key]), `Quality regressions: ${key}`).toEqual([]);
  });
}
