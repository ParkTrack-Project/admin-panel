import type { Locator, Page } from '@playwright/test';
import { test, expect, button, openFixture, openLabeler, openReview, waitForRoute, settleLayout } from './fixtures';
import { scanAccessibility } from './baseline-metrics';

async function captureState(page: Page, state: string) {
  const path = test.info().outputPath(`${state}.png`);
  await page.screenshot({ path, animations: 'disabled', caret: 'hide' });
  await test.info().attach(state, { path, contentType: 'image/png' });
}

async function expectAccessible(page: Page, state: string) {
  await settleLayout(page);
  const { measurement, findings } = await scanAccessibility(page);
  await test.info().attach(`axe-${state}`, { body: JSON.stringify(findings, null, 2), contentType: 'application/json' });
  await captureState(page, state);
  expect(measurement.violations, `WCAG A/AA findings in ${state}`).toEqual([]);
  expect(measurement.incomplete.filter(rule => rule.id === 'aria-prohibited-attr'), `Unsupported ARIA in ${state}`).toEqual([]);
}

function contrast(foreground: string, background: string) {
  const luminance = (color: string) => {
    const channels = color.match(/^rgba?\(([^)]+)\)$/)?.[1].split(',').map(Number);
    if (!channels || channels.length < 3 || (channels.length === 4 && channels[3] !== 1)) throw new Error(`Expected opaque computed RGB, got ${color}`);
    return channels.slice(0, 3).map(channel => channel / 255)
      .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
      .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
  };
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

async function expectFrameFits(image: Locator) {
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(element => {
    const frame = element.getBoundingClientRect();
    const stage = element.parentElement!.getBoundingClientRect();
    return getComputedStyle(element).objectFit === 'contain' && frame.height <= stage.height + 1 && frame.width <= stage.width + 1
      && frame.top >= stage.top - 1 && frame.bottom <= stage.bottom + 1;
  })).toBe(true);
}

test('skip link and keyboard sidebar navigation focus the content, preserving the hash route', async ({ page }) => {
  await openFixture(page, 'dashboard');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Перейти к содержимому' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page).toHaveURL(/#\/$/);
  const profile = page.getByRole('link', { name: /^Мой профиль/ });
  await expect(profile).toHaveAccessibleName('Мой профиль — Тестовый администратор Администратор');
  await button(page, 'Свернуть сайдбар').click();
  await expect(profile).toHaveAccessibleName('Мой профиль — Тестовый администратор Администратор');
  await button(page, 'Развернуть сайдбар').click();
  const cameras = page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link', { name: 'Камеры', exact: true });
  await cameras.focus();
  await page.keyboard.press('Enter');
  await waitForRoute(page, 'cameras');
  await expect(page.getByRole('main')).toBeFocused();
});

test('quick navigation uses permitted destinations and restores focus when closed', async ({ page }) => {
  await openFixture(page, 'dashboard');
  const opener = page.getByRole('button', { name: 'Поиск Ctrl K' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Быстрый переход' });
  const input = dialog.getByRole('textbox', { name: 'Поиск по разделам' });
  await expect(input).toBeFocused();
  await input.fill('экспорт');
  await expect(dialog.getByRole('button', { name: 'Мои списки' })).toBeVisible();
  await expectAccessible(page, 'quick-navigation');
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await opener.click();
  await input.fill('экспорт');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await waitForRoute(page, 'detection-lists');
  await expect(page.getByRole('main')).toBeFocused();
  await openFixture(page, 'zones', 'parking');
  await page.keyboard.press('Control+k');
  await expect(input).toBeFocused();
  for (const label of ['Камеры', 'Аналитика', 'Качество', 'Мои списки']) {
    await expect(dialog.getByRole('button', { name: label, exact: true })).toHaveCount(0);
  }
  await expect(dialog.getByRole('button', { name: /Парковки/ })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) test(`mobile drawer contains focus and nested confirmation restores its invoker (${theme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: 390, height: 844 });
  await openFixture(page, 'quality');
  const toggle = page.locator('.shell-mobile-toggle');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: 'Качество', exact: true })).toBeFocused();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await expect(page.locator('.admin-header-actions')).toHaveAttribute('inert', '');
  const logout = button(page, 'Выйти из аккаунта');
  await logout.focus();
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(logout).toBeFocused();
  await expectAccessible(page, `mobile-navigation-${theme}`);

  await logout.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Выйти из аккаунта?' });
  const cancel = dialog.getByRole('button', { name: 'Остаться' });
  const confirm = dialog.getByRole('button', { name: 'Выйти', exact: true });
  await expect(cancel).toBeFocused();
  // Axe cannot infer background colors through the native modal/backdrop in
  // this narrow state. Verify the actual opaque dialog surface and text.
  const colors = await dialog.evaluate(element => ({
    background: getComputedStyle(element).backgroundColor,
    title: getComputedStyle(element.querySelector('h2')!).color,
    message: getComputedStyle(element.querySelector('p')!).color,
    cancel: getComputedStyle(element.querySelector('.ghost.button')!).color,
    confirm: getComputedStyle(element.querySelector('.primary.button')!).color,
    confirmBackground: getComputedStyle(element.querySelector('.primary.button')!).backgroundColor
  }));
  for (const text of [colors.title, colors.message, colors.cancel]) expect(contrast(text, colors.background)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(colors.confirm, colors.confirmBackground)).toBeGreaterThanOrEqual(4.5);
  await expectAccessible(page, `mobile-confirmation-${theme}`);
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(logout).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  await expect(page.locator('.admin-header-actions')).not.toHaveAttribute('inert', '');

  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: 'Камеры', exact: true }).focus();
  await page.keyboard.press('Enter');
  await waitForRoute(page, 'cameras');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

for (const theme of ['light', 'dark'] as const) {
  test(`profile membership table has headings and scrolls by keyboard (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 390, height: 844 });
    await openFixture(page, 'profile', 'parking');
    const region = page.getByRole('region', { name: 'Доступы к организациям' });
    const table = region.getByRole('table', { name: 'Доступы к организациям' });
    await expect(table.getByRole('columnheader')).toHaveCount(6);
    await expect(table.getByRole('rowheader', { name: '#1' })).toBeVisible();
    await expect(region).toHaveAttribute('tabindex', '0');
    await region.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => region.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    await expectAccessible(page, `membership-table-${theme}`);
  });
}

test('field validation sets accessible errors and moves focus to the invalid input', async ({ page }) => {
  await openFixture(page, 'profile');
  const name = page.getByRole('textbox', { name: 'Полное имя' });
  await name.fill('');
  await button(page, 'Сохранить профиль').click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('Имя не должно быть пустым.');
  await expect(page.getByRole('alert')).toHaveText('Имя не должно быть пустым.');
  await name.fill('Тестовый администратор');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  const password = page.getByLabel('Новый пароль', { exact: true });
  await page.getByLabel('Текущий пароль', { exact: true }).fill('fixture-old-password');
  await password.fill('short');
  await page.getByLabel('Подтверждение', { exact: true }).fill('short');
  await button(page, 'Обновить пароль').click();
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(password).toHaveAccessibleDescription('Новый пароль должен содержать минимум 8 символов.');
  await expectAccessible(page, 'profile-validation');
});

test('calibration dialog focuses the editor, wraps Tab, and returns focus on Escape', async ({ page }) => {
  await openFixture(page, 'cameras');
  await button(page, 'Камера 2').click();
  const details = page.getByRole('region', { name: 'Карточка камеры Камера 2' });
  await details.getByRole('button', { name: 'Редактировать камеру' }).click();
  await details.getByText('Расширенные настройки', { exact: true }).click();
  const opener = details.getByRole('button', { name: 'Развернуть редактор JSON' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Редактор калибровки' });
  const editor = dialog.getByRole('textbox', { name: 'JSON калибровки' });
  const apply = dialog.getByRole('button', { name: 'Применить' });
  const close = dialog.getByRole('button', { name: 'Закрыть без применения' });
  await expect(editor).toBeFocused();
  await apply.focus();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(apply).toBeFocused();
  await editor.fill('{invalid');
  await apply.click();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveAttribute('aria-invalid', 'true');
  await expect(editor).toHaveAccessibleDescription('Проверьте синтаксис JSON.');
  await expectAccessible(page, 'calibration-validation');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('list picker opens with its heading focused and restores the invoking button', async ({ page }) => {
  await openFixture(page, 'quality');
  await button(page, 'Ошибочные распознавания').click();
  const registry = page.locator('.admin-registry');
  for (const id of ['#1000', '#999']) await registry.getByRole('row').filter({ has: button(page, id) }).getByRole('checkbox').check();
  const opener = page.getByRole('button', { name: /^В мои списки/ });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Добавить в мои списки' });
  await expect(dialog.getByRole('heading')).toBeFocused();
  const checkbox = dialog.getByRole('checkbox', { name: /Проверка \(уже в списке: 2\/2\)/ });
  await expect(checkbox).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(checkbox).toBeFocused();
  await expectAccessible(page, 'list-picker-keyboard');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('artifact and analytics disclosures respond to Escape and preserve labels', async ({ page }) => {
  const review = await openReview(page);
  const artifacts = review.locator('details.artifact-menu');
  const summary = artifacts.locator('summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(artifacts.getByRole('button', { name: 'Исходный кадр', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(artifacts).not.toHaveAttribute('open', '');
  await expect(summary).toBeFocused();

  await openFixture(page, 'analytics');
  const filters = page.getByRole('region', { name: 'Фильтры аналитики' });
  const cameras = filters.locator('details.analytics-filter-disclosure').first();
  const cameraSummary = cameras.locator('summary');
  await cameraSummary.focus();
  await page.keyboard.press('Enter');
  const search = cameras.getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill('ID 1');
  await expect(cameras.getByRole('checkbox')).toHaveCount(1);
  await cameras.getByRole('checkbox', { name: 'Камера 1 · #1', exact: true }).check();
  await page.keyboard.press('Escape');
  await expect(cameraSummary).toBeFocused();
  await expect(cameras).not.toHaveAttribute('open', '');
  await expect(button(page, 'Убрать фильтр Камера 1 · #1')).toBeVisible();
  const parameters = filters.locator('details.analytics-filter-disclosure').last();
  await parameters.locator('summary').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(parameters.getByLabel('Детализация')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(parameters.locator('summary')).toBeFocused();
  await expect(parameters).not.toHaveAttribute('open', '');
  await expectAccessible(page, 'active-filters');
});

for (const theme of ['light', 'dark'] as const) {
  test(`chart labels, focus indicator, tooltip and map error contrast (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await openFixture(page, 'analytics');
    const chart = page.locator('.analytics-chart').filter({ has: page.locator('.chart-legend') }).first();
    const point = chart.locator('.chart-point-hit').first();
    await page.keyboard.press('Tab'); // keyboard focus-visible modality
    await point.focus();
    await expect(chart.locator('.chart-tooltip')).toBeVisible();
    const colors = await chart.evaluate(element => ({
      background: getComputedStyle(element.querySelector('svg')!).backgroundColor,
      tick: getComputedStyle(element.querySelector('.chart-axis-tick')!).fill,
      axis: getComputedStyle(element.querySelector('.chart-axis-label')!).fill,
      focus: getComputedStyle(element.querySelector('.chart-point-hit')!).stroke,
      tooltipBackground: getComputedStyle(element.querySelector('.chart-tooltip rect')!).fill,
      tooltipText: getComputedStyle(element.querySelector('.chart-tooltip text')!).fill
    }));
    expect(contrast(colors.tick, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.axis, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.focus, colors.background)).toBeGreaterThanOrEqual(3);
    expect(contrast(colors.tooltipText, colors.tooltipBackground)).toBeGreaterThanOrEqual(4.5);
    await captureState(page, `chart-tooltip-${theme}`);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(chart.locator('.chart-tooltip')).toBeHidden();
    await expect(point).toBeFocused();
    const legend = chart.locator('.chart-legend button').first();
    await legend.click();
    await expect(legend).toHaveAttribute('aria-pressed', 'false');
    const muted = await legend.evaluate(element => ({ color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor }));
    expect(contrast(muted.color, muted.background)).toBeGreaterThanOrEqual(4.5);

    const occupancy = page.getByRole('tab', { name: 'Занятость' });
    await occupancy.focus();
    await page.keyboard.press('ArrowRight');
    const infrastructure = page.getByRole('tab', { name: 'Инфраструктура' });
    await expect(infrastructure).toBeFocused();
    await expect(infrastructure).toHaveAttribute('aria-selected', 'true');
    const overlay = page.locator('.map-status-overlay.error');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('role', 'alert');
    const mapColors = await overlay.evaluate(element => ({ color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor }));
    expect(contrast(mapColors.color, mapColors.background)).toBeGreaterThanOrEqual(4.5);
    await expect(page.getByRole('button', { name: /^Аналитика камеры #\d+$/ })).toHaveCount(57);
    await expectAccessible(page, `infrastructure-${theme}`);
  });
}

test('camera snapshot fullscreen is modal and keyboard-closeable', async ({ page }) => {
  await openFixture(page, 'analytics');
  await page.getByRole('tab', { name: 'Инфраструктура' }).click();
  await button(page, 'Аналитика камеры #1').click();
  await expect(page.getByRole('heading', { name: 'Аналитика камеры #1' })).toBeVisible();
  const opener = button(page, 'На весь экран');
  await expect(opener).toBeEnabled();
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Полноэкранный просмотр снимка камеры' });
  const close = dialog.getByRole('button', { name: 'Закрыть полноэкранный просмотр' });
  const modes = dialog.getByRole('group', { name: 'Вариант снимка камеры' }).getByRole('button');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(modes.first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await dialog.getByRole('button', { name: 'Последнее распознавание' }).click();
  await expect(dialog.getByRole('button', { name: 'Последнее распознавание' })).toHaveAttribute('aria-pressed', 'true');
  await expectFrameFits(dialog.getByRole('img', { name: 'Снимок камеры' }));
  await expectAccessible(page, 'camera-fullscreen');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('legacy image comparison fallback traps focus and supports keyboard image switching', async ({ page }) => {
  await openFixture(page, 'analytics');
  await page.goto('/#/analytics?view=detection&detectionRunId=2000');
  await expect(page.getByRole('heading', { name: 'Распознавание #2000' })).toBeVisible();
  const raw = page.locator('.analytics-detection-image').filter({ has: page.getByRole('heading', { name: 'Исходное изображение' }) });
  await expect(raw.getByRole('img')).toBeVisible();
  const opener = raw.getByRole('button', { name: 'На весь экран' });
  // Some browsers deny native fullscreen. The synthetic rejection verifies
  // the fixed-overlay fallback without depending on the OS window state.
  await page.evaluate(() => { document.documentElement.requestFullscreen = async () => { throw new Error('Fixture fullscreen unavailable'); }; });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Полноэкранное сравнение изображений' });
  const close = dialog.getByRole('button', { name: 'Закрыть полноэкранный просмотр' });
  await expect(close).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('button', { name: 'С разметкой' })).toHaveAttribute('aria-pressed', 'true');
  await expectFrameFits(dialog.getByRole('img', { name: 'Изображение с разметкой' }));
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Исходное', exact: true })).toBeFocused();
  await expectAccessible(page, 'legacy-fullscreen');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('legacy fullscreen closes correctly when Chromium grants the native fullscreen request', async ({ page }) => {
  await openFixture(page, 'analytics');
  await page.goto('/#/analytics?view=detection&detectionRunId=2000');
  const raw = page.locator('.analytics-detection-image').filter({ has: page.getByRole('heading', { name: 'Исходное изображение' }) });
  await expect(raw.getByRole('img')).toBeVisible();
  const opener = raw.getByRole('button', { name: 'На весь экран' });
  await page.evaluate(() => {
    const root = document.documentElement;
    const original = root.requestFullscreen.bind(root);
    root.requestFullscreen = async () => {
      try { await original(); root.dataset.fixtureFullscreen = 'entered'; }
      catch (error) { root.dataset.fixtureFullscreen = 'denied'; throw error; }
    };
  });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Полноэкранное сравнение изображений' });
  await expect(page.locator('html')).toHaveAttribute('data-fixture-fullscreen', /entered|denied/);
  const entered = await page.locator('html').getAttribute('data-fixture-fullscreen') === 'entered';
  test.info().annotations.push({ type: 'native-fullscreen', description: entered ? 'Granted by Chromium' : 'Denied by Chromium; modal fallback exercised' });
  if (entered) await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
  const close = dialog.getByRole('button', { name: 'Закрыть полноэкранный просмотр' });
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(opener).toBeFocused();
});

test('recognition, health, and feedback data expose column headings and keyboard row actions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFixture(page, 'analytics');
  await page.getByRole('tab', { name: 'Инфраструктура' }).click();
  const health = page.getByRole('table', { name: 'Состояние зон' });
  await expect(health.getByRole('columnheader')).toHaveCount(12);
  const zone = health.getByRole('button', { name: 'Зона #1 — открыть аналитику' });
  await zone.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Аналитика зоны #1' })).toBeVisible();

  await openFixture(page, 'analytics');
  await page.getByRole('tab', { name: 'Распознавания' }).click();
  const detections = page.getByRole('region', { name: 'Список распознаваний' });
  await expect(detections).toBeVisible();
  const checkbox = detections.getByRole('checkbox').first();
  await checkbox.focus();
  await page.keyboard.press('Space');
  await expect(checkbox).toBeChecked();
  await expect(detections.getByText('Выбрано · 1')).toBeVisible();
  await page.locator('#rows-per-page').selectOption('100');
  await button(page, 'Далее').click();
  const detail = detections.getByRole('button', { name: /#1000/ });
  await detail.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Результат' })).toBeVisible();
  await button(page, 'Параметры').press('Enter');
  await button(page, 'Подробности и история оценок').press('Enter');
  await expect(page.getByRole('heading', { name: 'Распознавание #1000' })).toBeVisible();
  const feedback = page.getByRole('table', { name: 'История оценок качества' });
  await expect(feedback.getByRole('columnheader')).toHaveCount(7);
  await feedback.getByRole('button', { name: /открыть оценку/ }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Подробная оценка' })).toBeVisible();
  await expectAccessible(page, 'feedback-detail-table');
});

test('administrator membership table preserves column and row semantics', async ({ page }) => {
  await openFixture(page, 'quality');
  await page.getByRole('link', { name: 'Тестовый оператор', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Профиль пользователя' })).toBeVisible();
  const table = page.getByRole('table', { name: 'Доступы к организациям' });
  await expect(table.getByRole('columnheader')).toHaveCount(5);
  await expect(table.getByRole('rowheader', { name: 'Тестовая организация' })).toBeVisible();
  await expectAccessible(page, 'admin-memberships');
});

test('focused registry rows remain visible when moving back above a sticky header', async ({ page }) => {
  await openFixture(page, 'cameras');
  await button(page, 'Камера 25').focus();
  await expect(button(page, 'Камера 25')).toBeFocused();
  const first = button(page, 'Камера 1');
  await first.focus();
  await expect(first).toBeFocused();
  await expect.poll(() => first.evaluate(element => {
    const header = element.closest('table')?.querySelector('thead')?.getBoundingClientRect();
    return header && element.getBoundingClientRect().top >= header.bottom - 1;
  })).toBeTruthy();
});

test('notifications have separate live channels; a focused toast is not removed by its timer', async ({ page }) => {
  await openFixture(page, 'profile');
  const name = page.getByRole('textbox', { name: 'Полное имя' });
  await name.fill('Тестовый администратор A11y');
  await name.press('Enter');
  const announcement = page.locator('[data-feedback-announcer="status"]');
  await expect(announcement).toHaveAttribute('aria-live', 'polite');
  await expect(announcement).toHaveText('Профиль сохранён.');
  const close = page.getByRole('button', { name: 'Закрыть уведомление' });
  await close.focus();
  await expect(close).toBeFocused();
  // This wait tests the actual 4.2 s dismiss timer, not page readiness.
  await page.waitForTimeout(4500);
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(close).toHaveCount(0);
  await expect(name).toBeFocused();

  await openLabeler(page);
  await page.locator('.image-viewport').evaluate(element => {
    (element as HTMLElement).requestFullscreen = async () => { throw new Error('Fixture fullscreen unavailable'); };
  });
  await button(page, 'На весь экран').click();
  const error = page.locator('[data-feedback-announcer="error"]');
  await expect(error).toHaveAttribute('aria-live', 'assertive');
  await expect(error).toHaveText('Не удалось переключить полноэкранный режим.');
});
