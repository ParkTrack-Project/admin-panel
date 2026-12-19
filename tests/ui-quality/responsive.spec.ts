import type { Locator, Page, TestInfo } from '@playwright/test';
import { test, expect, button, openFixture, openLabeler, openReview, settleLayout, measureOverflow } from './fixtures';
import { screens } from './screens';

type Viewport = { width: number; height: number };
const sizeOf = ({ width, height }: Viewport) => `${width}x${height}`;
const portrait = [{ width: 320, height: 568 }, { width: 430, height: 932 }];
const landscape = [{ width: 667, height: 375 }, { width: 844, height: 390 }];
const larger = [{ width: 768, height: 1024 }, { width: 1024, height: 768 },
  { width: 1366, height: 650 }, { width: 1920, height: 1080 }];

// Inner table/image scrollers are intentional. No scrolling or clipping of an
// entire page, shell, form, or editor toolbar is intended along the x axis.
async function checkLayout(page: Page, info: TestInfo, viewport: Viewport) {
  await page.setViewportSize(viewport);
  await settleLayout(page);
  // ResizeObserver and a newly loaded chart can span more than two frames
  // in WebKit. Wait for the actual readable layout, not a fixed sleep.
  await expect.poll(() => page.evaluate(() => Array.from(document.querySelectorAll<SVGSVGElement>('.analytics-chart svg')).every(svg => {
    if (!svg.getBoundingClientRect().width) return true;
    const tick = svg.querySelector<SVGTextElement>('.chart-axis-tick');
    const matrix = tick?.getScreenCTM();
    return !tick || !!matrix && parseFloat(getComputedStyle(tick).fontSize) * Math.hypot(matrix.a, matrix.b) >= 10.5;
  })), { timeout: 5000, message: `Chart labels settle at ${sizeOf(viewport)}` }).toBeTruthy();
  const overflow = await measureOverflow(page);
  const issues = await page.evaluate(() => {
    const issues: string[] = [];
    const selectors = [
      '.admin-header', '.admin-sidebar', '.camera-admin-sidebar', '.analytics-filter-bar',
      '.analytics-filter-menu', '.camera-preview', '.image-viewport > .toolbar',
      '.labeler-imagebar', '.labeler-zone-detail', '.detection-review-inspector', 'dialog[open]'
    ];
    for (const selector of selectors) for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (!element.getClientRects().length) continue;
      const excess = element.scrollWidth - element.clientWidth;
      if (excess > 0) issues.push(`${selector}: ${excess}px`);
      if (element.matches('.admin-sidebar') && element.scrollHeight > element.clientHeight + 1
        && !['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
        issues.push('Sidebar content extends below the viewport without a scroll region');
    }
    for (const dialog of document.querySelectorAll('dialog[open]')) {
      const rect = dialog.getBoundingClientRect();
      if (rect.left < -1 || rect.top < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1)
        issues.push('Open dialog exceeds viewport');
    }
    const editor = document.querySelector('.legacy-labeler-grid:not([hidden]) .image-viewport');
    if (editor && editor.getBoundingClientRect().height < 270) issues.push('Labeling editor has less than 270px of height');
    for (const svg of document.querySelectorAll<SVGSVGElement>('.analytics-chart svg')) {
      if (!svg.getBoundingClientRect().width) continue;
      const tick = svg.querySelector<SVGTextElement>('.chart-axis-tick');
      const matrix = tick?.getScreenCTM();
      if (tick && matrix && parseFloat(getComputedStyle(tick).fontSize) * Math.hypot(matrix.a, matrix.b) < 10.5)
        issues.push('Chart axis labels have shrunk below readable size');
      const labels = Array.from(svg.querySelectorAll('[data-axis="x"]'), node => node.getBoundingClientRect())
        .sort((a, b) => a.left - b.left);
      if (labels.some((label, i) => i > 0 && label.left < labels[i - 1].right - 1))
        issues.push('Chart time labels overlap');
    }
    return issues;
  });
  if (Object.values(overflow).some(value => value > 0) || issues.length) {
    const screenshot = info.outputPath(`layout-${sizeOf(viewport)}.png`);
    await page.screenshot({ path: screenshot, animations: 'disabled' });
    await info.attach(sizeOf(viewport), { path: screenshot, contentType: 'image/png' });
    if (overflow.mainPx) {
      const overflowing = await page.evaluate(() => {
        const main = document.querySelector('main');
        if (!main) return [];
        const edge = main.getBoundingClientRect().right;
        return Array.from(main.querySelectorAll<HTMLElement>('*'))
          .filter(node => !node.closest('dialog,.table-scroll,.registry-table-scroll,.detection-viewport-frame,[hidden]')
            && node.getBoundingClientRect().right > edge + 1)
          .slice(0, 30)
          .map(node => ({ tag: node.tagName, className: node.getAttribute('class'), width: node.getBoundingClientRect().width,
            right: node.getBoundingClientRect().right, parent: node.parentElement?.getAttribute('class') }));
      });
      await info.attach(`overflow-${sizeOf(viewport)}`, { body: JSON.stringify(overflowing, null, 2), contentType: 'application/json' });
    }
  }
  expect.soft(overflow, `Outer overflow at ${sizeOf(viewport)}`).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
  expect.soft(issues, `Nested panel layout at ${sizeOf(viewport)}`).toEqual([]);
}

// Open each screen on a compact portrait viewport, rotate/resize it, then
// reopen it at desktop width. This catches both initial and transition states.
for (const [name, open] of Object.entries(screens)) {
  test(`reflow: ${name}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(portrait[0]);
    await open(page);
    for (const viewport of [...portrait, ...landscape, ...larger.slice(0, 2)]) {
      await test.step(sizeOf(viewport), () => checkLayout(page, info, viewport));
    }
    await page.setViewportSize(larger[2]);
    await open(page);
    for (const viewport of larger.slice(2)) {
      await test.step(sizeOf(viewport), () => checkLayout(page, info, viewport));
    }
  });
}

// CSS/JS viewport breakpoint boundaries, not just common device names.
const boundaries: [string, number[]][] = [
  ['dashboard', [760, 900]],
  ['camera-detail', [760, 900, 1280]],
  ['analytics-forecast', [720, 760, 900, 1100]],
  ['labeler', [760, 900]],
  ['users', [760, 900, 1180]],
  ['detection-review', [760, 900, 1100]],
];
for (const [name, widths] of boundaries) {
  test(`breakpoints (dark): ${name}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme: 'dark' });
    await screens[name](page);
    for (const width of widths.flatMap(width => [width - 1, width, width + 1])) {
      const viewport = { width, height: 650 };
      await test.step(sizeOf(viewport), () => checkLayout(page, info, viewport));
    }
  });
}

async function setContainerWidth(page: Page, container: Locator, target: number) {
  const contentWidth = () => container.evaluate(node => {
    const css = getComputedStyle(node);
    return node.getBoundingClientRect().width - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
      - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth);
  });
  // Compensate for sidebar, card padding and engine-specific scrollbar width,
  // rather than assuming a container breakpoint is a viewport breakpoint.
  for (let i = 0; i < 5; i++) {
    const width = await contentWidth();
    if (Math.abs(width - target) < .5) break;
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ ...viewport, width: viewport.width + Math.round(target - width) });
    await settleLayout(page);
  }
  expect(await contentWidth()).toBeCloseTo(target, 0);
  return page.viewportSize()!;
}

test('camera and review layouts switch at their actual container boundaries', async ({ page }, info) => {
  await page.setViewportSize({ width: 870, height: 900 });
  await screens['camera-detail'](page);
  const camera = page.locator('.camera-preview').first();
  for (const width of [559, 561]) {
    const viewport = await setContainerWidth(page, camera, width);
    await checkLayout(page, info, viewport);
    expect(await camera.locator('.camera-preview-header').evaluate(node => getComputedStyle(node).display))
      .toBe(width <= 560 ? 'grid' : 'flex');
  }
  await page.setViewportSize({ width: 1120, height: 900 });
  await openReview(page);
  const review = page.locator('.detection-review-workspace');
  for (const width of [819, 821]) {
    const viewport = await setContainerWidth(page, review, width);
    await checkLayout(page, info, viewport);
    const columns = await review.locator('.detection-review-layout').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(width < 820 ? 1 : 2);
  }
});

test('mobile menu closes across shell breakpoints and all navigation stays reachable in short viewports', async ({ page }, info) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await openFixture(page, 'dashboard');
  await button(page, 'Открыть меню').click();
  const logout = button(page, 'Выйти из аккаунта');
  await logout.scrollIntoViewIfNeeded();
  await expect(logout).toBeInViewport({ ratio: 1 });
  await logout.click();
  const confirm = page.getByRole('dialog', { name: 'Выйти из аккаунта?' });
  await confirm.getByRole('button', { name: 'Остаться' }).click();
  await expect(button(page, 'Закрыть меню')).toBeVisible();
  await checkLayout(page, info, { width: 761, height: 375 });
  await expect(page.locator('.admin-app')).toHaveAttribute('data-mobile-nav', 'closed');
  await expect(page.getByRole('main')).not.toHaveAttribute('inert', '');
  await logout.scrollIntoViewIfNeeded();
  await expect(logout).toBeInViewport({ ratio: 1 });
  await checkLayout(page, info, { width: 760, height: 375 });
  await expect(button(page, 'Открыть меню')).toBeVisible();
  await button(page, 'Открыть меню').click();
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link', { name: 'Камеры', exact: true }).click();
  await expect(button(page, 'Камера 1')).toBeVisible();
  await expect(page.locator('.admin-app')).toHaveAttribute('data-mobile-nav', 'closed');
});

test('sidebar resizing supports drag, cancellation, keyboard and persistent responsive width', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFixture(page, 'dashboard');
  const handle = page.getByRole('separator', { name: 'Ширина боковой панели' });
  const sidebar = page.locator('.admin-sidebar');
  const expectWidth = async (width: number) => {
    await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(width);
  };
  await expectWidth(192);
  const dragFrom = (await handle.boundingBox())!;
  await page.mouse.move(dragFrom.x + dragFrom.width / 2, dragFrom.y + dragFrom.height / 2);
  await page.mouse.down();
  await page.mouse.move(dragFrom.x + dragFrom.width / 2 + 112, dragFrom.y + dragFrom.height / 2, { steps: 8 });
  await page.mouse.up();
  await expectWidth(304);
  await expect(handle).toHaveAttribute('aria-valuenow', '304');
  const cancelFrom = (await handle.boundingBox())!;
  await page.mouse.move(cancelFrom.x + cancelFrom.width / 2, cancelFrom.y + cancelFrom.height / 2);
  await page.mouse.down();
  await page.mouse.move(cancelFrom.x + cancelFrom.width / 2 - 48, cancelFrom.y + cancelFrom.height / 2, { steps: 4 });
  await expectWidth(256);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expectWidth(304);
  await handle.press('ArrowRight');
  await expectWidth(320);
  await page.reload();
  await expectWidth(320);
  await handle.press('End');
  await expectWidth(384);
  await checkLayout(page, info, { width: 1024, height: 768 });
  await expectWidth(256);
  await expect(handle).toHaveAttribute('aria-valuemax', '256');
  await checkLayout(page, info, { width: 1440, height: 900 });
  await expectWidth(384);
  await button(page, 'Свернуть сайдбар').click();
  await expectWidth(68);
  await expect(handle).toBeHidden();
  await button(page, 'Развернуть сайдбар').click();
  await expectWidth(384);
  await checkLayout(page, info, { width: 390, height: 844 });
  await expect(handle).toBeHidden();
  await button(page, 'Открыть меню').click();
  await expectWidth(320);
  await button(page, 'Закрыть меню').click();
  await checkLayout(page, info, { width: 1440, height: 900 });
  await expectWidth(384);
  await handle.dblclick();
  await expectWidth(192);
});

test('expanded sidebar keeps dense workspaces responsive as available content width changes', async ({ page }, info) => {
  test.setTimeout(120_000);
  for (const name of ['dashboard', 'camera-detail', 'labeler', 'analytics', 'analytics-forecast', 'detection-review', 'partners'] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await screens[name](page);
    const expand = button(page, 'Развернуть сайдбар');
    if (await expand.isVisible()) await expand.click();
    const handle = page.getByRole('separator', { name: 'Ширина боковой панели' });
    await handle.press('End');
    await expect(handle).toHaveAttribute('aria-valuenow', '384');
    for (const viewport of [{ width: 1366, height: 650 }, { width: 1152, height: 800 }, { width: 1024, height: 768 }, { width: 844, height: 390 }]) {
      await test.step(`${name}: ${sizeOf(viewport)}`, () => checkLayout(page, info, viewport));
    }
  }
});

test('calibration dialog stays editable and applicable at keyboard-height CSS viewports', async ({ page }, info) => {
  await screens['calibration-dialog'](page);
  const dialog = page.getByRole('dialog', { name: 'Редактор калибровки' });
  const draft = dialog.getByRole('textbox', { name: 'JSON калибровки' });
  for (const viewport of [{ width: 390, height: 420 }, { width: 320, height: 320 }]) {
    await checkLayout(page, info, viewport);
    await draft.fill('{invalid');
    await dialog.getByRole('button', { name: 'Применить' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Проверьте синтаксис JSON.');
  }
  await draft.fill('{"fixture":true,"image_width":640}');
  await dialog.getByRole('button', { name: 'Применить' }).click();
  await expect(dialog).toBeHidden();
  await button(page, 'Сохранить настройки').click();
  await expect(button(page, 'Сохранить настройки')).toBeDisabled();
});

test('list picker can create a list and review can save at narrow/short viewport', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 420 });
  await screens['list-picker-dialog'](page);
  const picker = page.getByRole('dialog', { name: 'Добавить в мои списки' });
  await picker.getByRole('textbox', { name: 'Название нового списка' }).fill('Список для узкого экрана');
  await checkLayout(page, info, { width: 320, height: 320 });
  await picker.getByRole('button', { name: 'Добавить' }).click();
  await expect(picker).toBeHidden();
  await checkLayout(page, info, { width: 390, height: 420 });
  const review = await openReview(page);
  await review.getByRole('combobox', { name: 'Оценка', exact: true }).selectOption('correct');
  await review.getByRole('textbox', { name: 'Комментарий' }).fill('Проверка на узком экране');
  const response = page.waitForResponse(r => r.url().endsWith('/detections/999/my-feedback') && r.request().method() === 'PUT');
  await review.getByRole('button', { name: 'Сохранить оценку' }).click();
  expect((await response).ok()).toBeTruthy();
});

test('labeler fit and collapsed panel have usable geometry at portrait, landscape and short desktop sizes', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openLabeler(page);
  await page.getByRole('button', { name: /Зона #1/ }).click();
  const badge = page.locator('.image-viewport .toolbar .badge');
  await button(page, 'Вписать кадр').click();
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 901, height: 430 }, { width: 1366, height: 420 }]) {
    await checkLayout(page, info, viewport);
    await button(page, 'Вписать кадр').click();
    const canvas = page.locator('.image-viewport canvas').first();
    await expect(canvas).toBeVisible();
    expect(await canvas.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(180);
    await button(page, 'Свернуть панель зон').click();
    await checkLayout(page, info, viewport);
    await button(page, 'Показать панель зон').click();
  }
  await button(page, 'Увеличить масштаб').click();
  const zoom = await badge.innerText();
  await checkLayout(page, info, { width: 390, height: 844 });
  await expect(badge).toHaveText(zoom);
});

test('forecast filters, populated charts and date fields fit even with disclosures open', async ({ page, baseURL }, info) => {
  const origin = new URL(baseURL!).origin;
  const points = [1, 2, 3, 4].map((i) => ({
    timestamp: `2026-06-01T11:${i * 10}:00.000Z`, zone_id: 1,
    predicted_occupancy_percent: 24 + i * 8, actual_occupancy_percent: 30 + i * 7,
  }));
  await page.route(url => url.origin === origin && url.pathname === '/api/v1/admin/analytics/occupancy-forecast',
    route => route.fulfill({ json: { points } }));
  await page.route(url => url.origin === origin && url.pathname === '/api/v1/admin/analytics/forecast-quality',
    route => route.fulfill({ json: { points, metrics: { mae_occupied_count: 1.25, mae_occupancy_percent: 4.5, bias_occupancy_percent: -.022, points_count: 4 } } }));
  await page.setViewportSize({ width: 320, height: 568 });
  await screens['analytics-forecast'](page);
  const filters = page.getByRole('region', { name: 'Фильтры аналитики' });
  const zones = filters.locator('summary').filter({ hasText: /^Зоны/ });
  await zones.click();
  await filters.getByRole('checkbox', { name: /Зона #1/ }).check();
  await zones.click();
  await expect(page.locator('.analytics-forecast-quality-metrics').first()).toContainText('4.5%');
  await expect(page.locator('.analytics-chart svg').first()).toBeVisible();
  const chart = page.locator('.analytics-chart').filter({ has: page.locator('.chart-point-hit') }).first();
  await chart.locator('.chart-point-hit').first().focus();
  await expect(chart.locator('.chart-tooltip')).toBeVisible();
  expect(await chart.evaluate(node => {
    const svg = node.querySelector('svg')!.getBoundingClientRect();
    const tooltip = node.querySelector('.chart-tooltip rect')!.getBoundingClientRect();
    return tooltip.left >= svg.left && tooltip.right <= svg.right && tooltip.top >= svg.top && tooltip.bottom <= svg.bottom;
  })).toBeTruthy();
  await page.keyboard.press('Escape');
  await page.locator('.analytics-forecast-quality-metrics').first().scrollIntoViewIfNeeded();
  await info.attach('forecast-320', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
  const parameters = filters.locator('summary').filter({ hasText: 'Параметры' });
  await parameters.click();
  for (const width of [320, 430, 720, 721, 760, 761, 900, 901, 1024, 1440]) {
    await checkLayout(page, info, { width, height: 568 });
    // A menu rendered outside its owning content scroller is not reachable,
    // even if the document's total width happens to stay unchanged.
    const input = filters.getByLabel('Прогнозы, созданные к');
    await input.scrollIntoViewIfNeeded();
    await expect(input).toBeInViewport({ ratio: 1 });
  }
  await parameters.click();
  await filters.getByRole('combobox', { name: 'Временной диапазон' }).selectOption('custom');
  await checkLayout(page, info, { width: 320, height: 568 });
  await expect(filters.getByLabel('Начало периода')).toBeVisible();
  await expect(filters.getByLabel('Конец периода')).toBeVisible();
});

test('long user-created names and unbroken descriptions remain readable without page overflow', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openFixture(page, 'detection-lists');
  await button(page, 'Новый список').click();
  const form = page.locator('form.section-panel');
  const name = 'ОченьДлинноеНазваниеСписка'.repeat(3);
  const description = 'ДлинныйНепрерывныйИдентификатор'.repeat(16);
  await form.getByRole('textbox', { name: 'Название', exact: true }).fill(name);
  await form.getByRole('textbox', { name: 'Описание', exact: true }).fill(description);
  await form.getByRole('button', { name: 'Создать' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('paragraph').filter({ hasText: description })).toBeVisible();
  await checkLayout(page, info, { width: 320, height: 568 });
  await checkLayout(page, info, { width: 844, height: 390 });
  await page.getByText('Редактировать список', { exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Описание', exact: true })).toHaveValue(description);
  await checkLayout(page, info, { width: 390, height: 420 });
});

test('camera registry remains usable through loading, local API error, empty search and recovery', async ({ page, baseURL }, info) => {
  const endpoint = (url: URL) => url.origin === new URL(baseURL!).origin && url.pathname === '/api/v1/cameras';
  let resume!: () => void;
  const loading = new Promise<void>(resolve => { resume = resolve; });
  await page.route(endpoint, async route => {
    await loading;
    await route.fulfill({ status: 400, json: { detail: 'Локальная проверка: ' + 'ДлинноеСообщениеОбОшибке'.repeat(12) } });
  }, { times: 1 });
  await page.setViewportSize({ width: 320, height: 568 });
  try {
    await page.goto('/__smoke?page=cameras&role=admin');
    await expect(button(page, 'Загрузка...')).toBeDisabled();
    await checkLayout(page, info, { width: 320, height: 568 });
  } finally { resume(); }
  await expect(page.getByRole('alert')).toBeVisible();
  await checkLayout(page, info, { width: 320, height: 568 });
  await button(page, 'Применить').click();
  await expect(button(page, 'Камера 1')).toBeVisible();
  const search = page.getByRole('textbox', { name: 'Поиск камер' });
  await search.fill('fixture-no-matching-camera');
  await button(page, 'Применить').click();
  await expect(page.getByText('Камеры не найдены.', { exact: true })).toBeVisible();
  await checkLayout(page, info, { width: 320, height: 568 });
  await search.clear();
  await button(page, 'Применить').click();
  await expect(button(page, 'Камера 1')).toBeVisible();
});

test('camera map unavailable state keeps both registry modes and map controls reachable', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openFixture(page, 'cameras');
  await button(page, 'Карта и список').click();
  const workspace = page.locator('.camera-map-workspace');
  await expect(workspace.getByRole('alert')).toBeVisible();
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 1024, height: 768 }]) {
    await checkLayout(page, info, viewport);
    await workspace.getByRole('button', { name: 'На весь экран' }).click({ trial: true });
  }
  await button(page, 'Таблица').click();
  await expect(workspace).toBeHidden();
  await expect(button(page, 'Камера 1')).toBeVisible();
});

test('fullscreen camera and portrait detection previews fit and close in both orientations', async ({ page }, info) => {
  await openFixture(page, 'analytics');
  await page.getByRole('tab', { name: 'Инфраструктура' }).click();
  await button(page, 'Аналитика камеры #1').click();
  await expect(page.getByRole('heading', { name: 'Аналитика камеры #1', exact: true })).toBeVisible();
  await expect(page.locator('.analytics-chart svg').nth(1)).toBeVisible();
  await checkLayout(page, info, { width: 320, height: 568 });
  const cameraOpener = button(page, 'На весь экран');
  await cameraOpener.click();
  async function verify(dialog: Locator, image: Locator) {
    for (const viewport of [{ width: 320, height: 568 }, { width: 667, height: 375 }, { width: 844, height: 390 }]) {
      await checkLayout(page, info, viewport);
      await expect.poll(() => image.evaluate(node => {
        const img = node as HTMLImageElement;
        const frame = img.getBoundingClientRect(), stage = img.parentElement!.getBoundingClientRect();
        return img.naturalWidth > 0 && getComputedStyle(img).objectFit === 'contain' && frame.width > 0 && frame.height > 80
          && frame.left >= stage.left - 1 && frame.right <= stage.right + 1
          && frame.top >= stage.top - 1 && frame.bottom <= stage.bottom + 1;
      })).toBeTruthy();
      await dialog.getByRole('button', { name: 'Закрыть полноэкранный просмотр' }).click({ trial: true });
    }
    await dialog.getByRole('button', { name: 'Закрыть полноэкранный просмотр' }).click();
    await expect(dialog).toBeHidden();
  }
  const camera = page.getByRole('dialog', { name: 'Полноэкранный просмотр снимка камеры' });
  await verify(camera, camera.getByRole('img', { name: 'Снимок камеры' }));
  await page.goto('/#/analytics?view=detection&detectionRunId=2000');
  const raw = page.locator('.analytics-detection-image').filter({ has: page.getByRole('heading', { name: 'Исходное изображение' }) });
  await expect(raw.getByRole('img')).toBeVisible();
  await checkLayout(page, info, { width: 320, height: 568 });
  // Exercise the existing fixed-dialog fallback at these viewport sizes,
  // independent of whether the host OS grants a native fullscreen request.
  await page.evaluate(() => { document.documentElement.requestFullscreen = async () => { throw new Error('Fixture fullscreen unavailable'); }; });
  await raw.getByRole('button', { name: 'На весь экран' }).click();
  const compare = page.getByRole('dialog', { name: 'Полноэкранное сравнение изображений' });
  await compare.getByRole('button', { name: 'С разметкой' }).click();
  await verify(compare, compare.getByRole('img', { name: 'Изображение с разметкой' }));
});

test('mobile drawer overlays sticky recognition filters and opens nested analytics links', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await screens['analytics-detections'](page);
  await page.locator('main').evaluate(main => { main.scrollTop = main.scrollHeight; });
  await expect(page.locator('.shell-tabs')).toBeHidden();
  await expect(page.locator('.shell-mobile-title')).toHaveText('Распознавания');
  await button(page, 'Открыть меню').click();
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  await expect(nav.getByRole('link', { name: 'Распознавания' })).toHaveAttribute('aria-current', 'page');
  expect(await page.locator('.list-controls').evaluate(filters => {
    const bounds = filters.getBoundingClientRect();
    return Boolean(document.elementFromPoint(85, bounds.top + 24)?.closest('#admin-sidebar'));
  })).toBe(true);
  await button(page, 'Аналитика').click();
  await expect(nav.getByRole('link', { name: 'Распознавания' })).toBeHidden();
  await button(page, 'Аналитика').click();
  await nav.getByRole('link', { name: 'Занятость' }).click();
  await expect(nav).toBeHidden();
  await expect(page.locator('.shell-mobile-title')).toHaveText('Занятость');
});
