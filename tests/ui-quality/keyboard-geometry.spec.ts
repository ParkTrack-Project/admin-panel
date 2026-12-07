import type { Locator, Page } from '@playwright/test';
import { test, expect, button, openFixture, openLabeler, settleLayout, measureOverflow } from './fixtures';
import { scanAccessibility } from './baseline-metrics';

const frame = (page: Page) => page.getByRole('group', { name: 'Кадр для разметки', exact: true });
const frameStatus = (page: Page) => page.locator('.image-viewport .geometry-view-status');
const mapEditor = (page: Page) => page.getByRole('complementary', { name: 'Редактор геометрии на карте' });
const frameEditor = (page: Page) => page.getByRole('complementary', { name: 'Зоны и свойства' });
const coordinates = (region: Locator) => region.locator('.geometry-vertex-fields');

// Reach user controls with actual Tab/Shift+Tab, not mouse clicks or a
// programmatic focus shortcut. The bound prevents accidental focus traps.
async function tabTo(page: Page, target: Locator, direction?: 'Tab' | 'Shift+Tab', limit = 180) {
  await expect(target).toBeVisible();
  // The Windows WebKit test host uses the browser's links-excluded Tab
  // preference. Verify native anchor focus and keyboard activation there;
  // the actual Tab traversal of links is exercised in Chromium and Firefox.
  if (page.context().browser()?.browserType().name() === 'webkit'
    && await target.evaluate(node => node instanceof HTMLAnchorElement)) {
    await target.focus();
    await expect(target).toBeFocused();
    return;
  }
  // Go in the direction of the control rather than cycling through browser
  // chrome at the end of the document (Firefox does not always wrap).
  const key = direction ?? (await target.evaluate(node => {
    const active = document.activeElement;
    return active && active !== document.body && active !== document.documentElement
      && !!(active.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING);
  }) ? 'Shift+Tab' : 'Tab');
  for (let i = 0; i <= limit; i++) {
    if (await target.evaluate(node => node === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  throw new Error(`Could not reach control by ${key}: ${await target.getAttribute('aria-label') ?? await target.innerText()}`);
}

async function activate(page: Page, target: Locator) {
  await tabTo(page, target);
  await page.keyboard.press('Enter');
}

async function openLabelerWithKeyboard(page: Page, role: 'admin' | 'viewer' = 'admin') {
  await openFixture(page, 'cameras', role);
  await activate(page, button(page, 'Камера 1'));
  await activate(page, button(page, 'Открыть разметчик'));
  await expect(page.getByRole('heading', { name: 'Парковочные зоны', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Зона #1/ })).toBeVisible();
  await activate(page, button(page, 'Live — свежий кадр'));
  await expect(page.locator('.image-viewport canvas').first()).toBeVisible();
  await tabTo(page, frame(page));
  await settleLayout(page);
}

async function openCoordinates(page: Page, panel: Locator) {
  if (!await panel.evaluate(node => (node as HTMLDetailsElement).open)) await activate(page, panel.locator('summary'));
  await expect(panel.locator('input[name="x"]')).toBeVisible();
}

async function typeNumber(page: Page, input: Locator, value: number) {
  await tabTo(page, input);
  await page.keyboard.press('Control+a');
  await page.keyboard.type(String(value));
  await expect.poll(() => input.evaluate(node => (node as HTMLInputElement).valueAsNumber)).toBe(value);
}

async function submitVertex(page: Page, panel: Locator, x: number, y: number) {
  await typeNumber(page, panel.locator('input[name="x"]'), x);
  await typeNumber(page, panel.locator('input[name="y"]'), y);
  await page.keyboard.press('Enter');
  await expect(panel.locator('input[name="x"]')).toBeFocused();
}

async function selectFirstVertex(page: Page, panel: Locator) {
  const preceding = await panel.locator('input[name="x"]').evaluate(node => node === document.activeElement);
  await tabTo(page, panel.getByRole('group', { name: /Перемещение вершины/ }), preceding ? 'Shift+Tab' : 'Tab');
  await page.keyboard.press('Home');
  await expect(panel.getByRole('combobox', { name: 'Вершина' })).toHaveValue('0');
}

async function pressRepeated(page: Page, key: string, count: number) {
  for (let i = 0; i < count; i++) await page.keyboard.press(key);
}

async function cursorCoordinates(page: Page): Promise<[number, number]> {
  const text = await frameStatus(page).innerText();
  const match = text.match(/X ([\d.,]+), Y ([\d.,]+) px/);
  if (!match) throw new Error('Keyboard cursor coordinates missing: ' + text);
  return [Number(match[1].replace(',', '.')), Number(match[2].replace(',', '.'))];
}

function trackWrites(page: Page) {
  const writes: string[] = [];
  page.on('request', request => {
    if (/\/api\/v1\/zones\/(?:new|\d+)$/.test(new URL(request.url()).pathname)
      && ['POST', 'PUT', 'DELETE'].includes(request.method())) writes.push(request.method());
  });
  return writes;
}

test('keyboard-only camera workflow draws, undoes, edits, maps and saves a new zone', async ({ page }) => {
  test.setTimeout(90_000);
  await openLabelerWithKeyboard(page);
  const writes = trackWrites(page);
  await page.keyboard.press('n');
  await expect(frameStatus(page)).toContainText('Вершины 0/4');
  const [cx, cy] = await cursorCoordinates(page);
  await pressRepeated(page, 'Shift+ArrowLeft', 8);
  await pressRepeated(page, 'Shift+ArrowUp', 6);
  await page.keyboard.press('Enter');
  await expect(frameStatus(page)).toContainText('Вершины 1/4');
  await pressRepeated(page, 'Shift+ArrowRight', 16);
  await page.keyboard.press('Enter');
  await expect(frameStatus(page)).toContainText('Вершины 2/4');
  await pressRepeated(page, 'Shift+ArrowDown', 12);
  await page.keyboard.press('Enter');
  await expect(frameStatus(page)).toContainText('Вершины 3/4');
  await pressRepeated(page, 'Shift+ArrowLeft', 16);
  await page.keyboard.press('Enter');
  await expect(frameEditor(page).getByRole('heading', { name: 'Новая зона', exact: true })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(frameStatus(page)).toContainText('Вершины 3/4');
  await page.keyboard.press('Control+Shift+z');
  await expect(frameEditor(page).getByRole('heading', { name: 'Новая зона', exact: true })).toBeVisible();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(frameStatus(page)).toContainText(`X ${cx - 79}, Y ${cy - 50} px`);
  await page.keyboard.press('Control+z');
  await expect(frameStatus(page)).toContainText(`X ${cx - 79}, Y ${cy - 60} px`);
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('s');
  await expect(page.locator('[data-feedback-announcer="error"]')).toContainText('На карте нужны четыре вершины');
  expect(writes).toEqual([]);

  await page.keyboard.press('m');
  const map = mapEditor(page);
  await expect(map.getByRole('heading', { name: 'Геометрия на карте' })).toBeFocused();
  const panel = coordinates(map);
  await openCoordinates(page, panel);
  for (const [x, y] of [[37.62, 55.75], [37.6205, 55.75], [37.6205, 55.7505], [37.62, 55.7505]]) {
    await submitVertex(page, panel, x, y);
  }
  await expect(map).toContainText('Вершины контура (4/4)');
  await selectFirstVertex(page, panel);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(panel.locator('input[name="x"]')).toHaveValue('37.6201');
  await expect(panel.locator('input[name="y"]')).toHaveValue('55.75001');
  await page.keyboard.press('Control+z');
  await expect(panel.locator('input[name="x"]')).toHaveValue('37.62');
  await page.keyboard.press('Control+Shift+z');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/v1/zones/new') && response.request().method() === 'POST');
  await activate(page, map.getByRole('button', { name: 'Сохранить зону' }));
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  const payload = response.request().postDataJSON();
  expect(payload.image_polygon).toEqual([[cx - 79, cy - 50], [cx + 80, cy - 60], [cx + 80, cy + 60], [cx - 80, cy + 60]]);
  expect(payload.geometry).toEqual({ type: 'Polygon', coordinates: [[
    [37.6201, 55.75001], [37.6205, 55.75], [37.6205, 55.7505], [37.62, 55.7505], [37.6201, 55.75001]
  ]] });
  expect(writes).toEqual(['POST']);
  await expect(frame(page)).toBeFocused();
  await expect(frameEditor(page).getByRole('heading', { name: 'Зона #3', exact: true })).toBeVisible();
});

test('canvas zone and vertex selection, keyboard history, save and focus exit', async ({ page }) => {
  await openLabeler(page);
  await tabTo(page, frame(page));
  const side = frameEditor(page);
  await page.keyboard.press('PageDown');
  await expect(side.getByRole('button', { name: /Зона #1/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('PageDown');
  await expect(side.getByRole('button', { name: /Зона #2/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Home');
  await page.keyboard.press('e');
  await expect(frameStatus(page)).toContainText('Вершина 1: X 60, Y 120 px');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('ArrowUp');
  await expect(frameStatus(page)).toContainText('Вершина 2: X 270, Y 119 px');
  await page.keyboard.press('Control+z');
  await expect(frameStatus(page)).toContainText('X 270, Y 120 px');
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Escape');
  await expect(frameStatus(page)).toContainText('Выбор зон · Зона #1');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('+');
  await page.keyboard.press('e');
  await expect(frameStatus(page)).toContainText('Вершина 2: X 270, Y 119 px');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/v1/zones/1') && response.request().method() === 'PUT');
  await page.keyboard.press('s');
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  expect(response.request().postDataJSON()).toEqual({ image_polygon: [[60, 120], [270, 119], [280, 320], [60, 320]] });
  await expect(frame(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Уменьшить масштаб')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(frame(page)).toBeFocused();
});

test('numeric editor corrects incomplete and invalid contours, validates bounds and preserves native input shortcuts', async ({ page }) => {
  test.setTimeout(90_000);
  await openLabeler(page);
  await tabTo(page, frame(page));
  const writes = trackWrites(page);
  await page.keyboard.press('n');
  const panel = coordinates(frameEditor(page));
  await openCoordinates(page, panel);
  await submitVertex(page, panel, 640, 10);
  await expect(panel.getByRole('alert')).toContainText('от 0 до 639');
  await expect(panel.locator('input[name="x"]')).toHaveAttribute('aria-invalid', 'true');
  await expect(frameStatus(page)).toContainText('Вершины 0/4');
  await submitVertex(page, panel, 10, 10);
  await submitVertex(page, panel, 100, 10);
  await selectFirstVertex(page, panel);
  await page.keyboard.press('ArrowRight');
  await expect(panel.locator('input[name="x"]')).toHaveValue('11');
  await expect(frameStatus(page)).toContainText('Вершины 2/4');
  await page.keyboard.press('Control+z');
  await expect(panel.locator('input[name="x"]')).toHaveValue('10');
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('End');
  await expect(panel.getByRole('combobox', { name: 'Вершина' })).toHaveValue('2');
  await submitVertex(page, panel, 100, 100);
  await submitVertex(page, panel, 100, 10); // duplicate second corner
  await expect(frameEditor(page)).toContainText('Контур должен быть выпуклым');
  expect(writes).toEqual([]);
  await submitVertex(page, panel, 10, 100);
  await expect(frameEditor(page).getByRole('heading', { name: 'Новая зона', exact: true })).toBeVisible();
  // Text field undo must never undo the last vertex.
  const x = panel.locator('input[name="x"]');
  await typeNumber(page, x, 20);
  await page.keyboard.press('Control+z');
  await expect(frameEditor(page).getByRole('heading', { name: 'Новая зона', exact: true })).toBeVisible();
  await expect(frameStatus(page)).toContainText('Вершина 4: X 10, Y 100 px');
  await expect(panel).toBeVisible();
});

test('history follows the correct surface and character shortcuts are scoped to the focused frame', async ({ page }) => {
  await openLabeler(page);
  await tabTo(page, frame(page));
  await page.keyboard.press('PageDown');
  await page.keyboard.press('e');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('m');
  const map = mapEditor(page);
  await expect(map.getByRole('heading', { name: 'Геометрия на карте' })).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(frame(page)).toBeFocused();
  await expect(frameStatus(page)).toContainText('X 60, Y 120 px');
  await page.keyboard.press('Control+Shift+z');
  await expect(map.getByRole('heading', { name: 'Геометрия на карте' })).toBeFocused();
  await activate(page, map.getByRole('button', { name: 'К разметке кадра' }));
  await expect(frame(page)).toBeFocused();
  await expect(frameStatus(page)).toContainText('X 61, Y 120 px');
  const writes = trackWrites(page);
  const navigation = page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link', { name: 'Камеры', exact: true });
  await tabTo(page, navigation);
  for (const key of ['n', 'e', 's', 'm', 'Control+z']) await page.keyboard.press(key);
  await expect(frameStatus(page)).toContainText('X 61, Y 120 px');
  expect(writes).toEqual([]);
  await tabTo(page, frame(page));
  await page.keyboard.press('n');
  await page.keyboard.press('Enter');
  await expect(frameStatus(page)).toContainText('Вершины 1/4');
  await page.keyboard.press('Escape');
  await expect(frameStatus(page)).toContainText('Выбор зон');
  await page.keyboard.press('Control+z');
  await expect(frameStatus(page)).toContainText('Вершины 1/4');
  await tabTo(page, navigation);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Несохранённые изменения' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('n');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(navigation).toBeFocused();
  await expect(frameStatus(page)).toContainText('Вершины 1/4');
});

test('existing map vertices reject a degenerate polygon and save only valid geographic changes', async ({ page }) => {
  await openLabeler(page);
  await tabTo(page, frame(page));
  await page.keyboard.press('PageDown');
  await page.keyboard.press('e');
  await page.keyboard.press('m');
  const map = mapEditor(page);
  const panel = coordinates(map);
  const writes = trackWrites(page);
  await openCoordinates(page, panel);
  await selectFirstVertex(page, panel);
  await submitVertex(page, panel, 37.6205, 55.75);
  await expect(map).toContainText('Контур на карте должен быть выпуклым.');
  await activate(page, map.getByRole('button', { name: 'Сохранить зону' }));
  await expect(map.getByRole('alert')).toContainText('На карте нужны четыре вершины');
  expect(writes).toEqual([]);
  await submitVertex(page, panel, 37.6201, 55.75001);
  const saved = page.waitForResponse(response => response.url().endsWith('/api/v1/zones/1') && response.request().method() === 'PUT');
  await activate(page, map.getByRole('button', { name: 'Сохранить зону' }));
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  expect(response.request().postDataJSON()).toEqual({ geometry: { type: 'Polygon', coordinates: [[
    [37.6201, 55.75001], [37.6205, 55.75], [37.6205, 55.7505], [37.62, 55.7505], [37.6201, 55.75001]
  ]] } });
  await expect(frame(page)).toBeFocused();
});

test('standalone creation form edits both geometries and saves without pointer input', async ({ page }) => {
  test.setTimeout(90_000);
  await openFixture(page, 'zones');
  await activate(page, page.getByRole('link', { name: 'Создать зону', exact: true }));
  const wizard = page.locator('.zone-create');
  await expect(wizard.getByRole('heading', { name: 'Создать парковочную зону' })).toBeVisible();
  const camera = wizard.getByRole('combobox', { name: 'Камера' });
  await expect(camera).toBeEnabled();
  await tabTo(page, camera);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(camera).toHaveValue('1');
  await expect(wizard.getByRole('img', { name: 'Кадр выбранной камеры' })).toBeVisible();
  let panel = coordinates(wizard);
  await openCoordinates(page, panel);
  for (const [x, y] of [[20, 20], [200, 20], [200, 200], [20, 200]]) await submitVertex(page, panel, x, y);
  await selectFirstVertex(page, panel);
  await page.keyboard.press('Shift+ArrowRight');
  await expect(panel.locator('input[name="x"]')).toHaveValue('30');
  await page.keyboard.press('Control+z');
  await expect(panel.locator('input[name="x"]')).toHaveValue('20');
  await page.keyboard.press('Control+Shift+z');
  await tabTo(page, wizard.getByRole('tab', { name: 'Контур на кадре' }));
  await page.keyboard.press('ArrowRight');
  await expect(wizard.getByRole('tab', { name: 'Свойства' })).toHaveAttribute('aria-selected', 'true');
  await typeNumber(page, wizard.getByRole('spinbutton', { name: 'Вместимость' }), 4);
  const location = wizard.getByRole('combobox', { name: 'Расположение' });
  await tabTo(page, location);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(location).toHaveValue('street');
  await tabTo(page, wizard.getByRole('tab', { name: 'Свойства' }));
  await page.keyboard.press('ArrowRight');
  panel = coordinates(wizard);
  await openCoordinates(page, panel);
  for (const [x, y] of [[37.62, 55.75], [37.6205, 55.75], [37.6205, 55.7505], [37.62, 55.7505]]) {
    await submitVertex(page, panel, x, y);
  }
  await selectFirstVertex(page, panel);
  await page.keyboard.press('ArrowUp');
  await expect(panel.locator('input[name="y"]')).toHaveValue('55.75001');
  await page.keyboard.press('Control+z');
  await expect(panel.locator('input[name="y"]')).toHaveValue('55.75');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/v1/zones/new') && response.request().method() === 'POST');
  await activate(page, wizard.getByRole('button', { name: 'Сохранить', exact: true }));
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  expect(response.request().postDataJSON()).toMatchObject({
    image_polygon: [[30, 20], [200, 20], [200, 200], [20, 200]],
    geometry: { type: 'Polygon', coordinates: [[[37.62, 55.75], [37.6205, 55.75], [37.6205, 55.7505], [37.62, 55.7505], [37.62, 55.75]]] },
    capacity: 4, location_type: 'street',
  });
  await expect(page).toHaveURL(/zoneId=3/);
});

test('read-only viewer can select zones but cannot mutate geometry with any shortcuts', async ({ page }) => {
  await openLabelerWithKeyboard(page, 'viewer');
  const writes = trackWrites(page);
  await page.keyboard.press('PageDown');
  await expect(frameEditor(page).getByRole('button', { name: /Зона #1/ })).toHaveAttribute('aria-pressed', 'true');
  for (const key of ['n', 'e', 'Enter', 'Shift+ArrowRight', 's', 'm', 'Control+z']) await page.keyboard.press(key);
  await expect(frameStatus(page)).toContainText('Выбор зон · Зона #1');
  await expect(button(page, 'Изменить вершины')).toBeDisabled();
  await expect(coordinates(frameEditor(page))).toHaveCount(0);
  await expect(mapEditor(page)).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('expanded vertex controls are usable and accessible in a short mobile viewport', async ({ page, browserName }, info) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 320, height: 568 });
  await openLabeler(page);
  await tabTo(page, frame(page));
  await page.keyboard.press('PageDown');
  await page.keyboard.press('e');
  const panel = coordinates(frameEditor(page));
  await openCoordinates(page, panel);
  await tabTo(page, panel.getByRole('group', { name: /Перемещение вершины/ }));
  await expect(panel.getByRole('group', { name: /Перемещение вершины/ })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowRight');
  await expect(panel.locator('input[name="x"]')).toHaveValue('61');
  async function verify(name: string) {
    await settleLayout(page);
    expect(await measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
    const screenshot = info.outputPath(name + '.png');
    await page.screenshot({ path: screenshot, animations: 'disabled' });
    await info.attach(name, { path: screenshot, contentType: 'image/png' });
    if (browserName === 'chromium') {
      const { measurement, findings } = await scanAccessibility(page);
      await info.attach('axe-' + name, { body: JSON.stringify(findings), contentType: 'application/json' });
      expect(measurement.violations).toEqual([]);
      expect(measurement.incomplete.filter(rule => rule.id === 'aria-prohibited-attr')).toEqual([]);
    }
  }
  await verify('keyboard-frame');
  await tabTo(page, frame(page));
  await page.keyboard.press('m');
  const map = mapEditor(page);
  await openCoordinates(page, coordinates(map));
  await selectFirstVertex(page, coordinates(map));
  await expect(coordinates(map).getByRole('group', { name: /Перемещение вершины/ })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowUp');
  await expect(coordinates(map).locator('input[name="y"]')).toHaveValue('55.75001');
  await verify('keyboard-map');
});
