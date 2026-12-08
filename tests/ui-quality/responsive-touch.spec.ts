import type { CDPSession, Locator, Page } from '@playwright/test';
import { test, expect, button, openFixture, openLabeler, settleLayout, measureOverflow } from './fixtures';
import { screens } from './screens';

// Chromium mobile emulation uses real browser touch input. CDP is used only
// to send multi-point gestures that Playwright's touchscreen.tap cannot send.
test.use({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

type Point = { x: number; y: number; id: number };
type Touch = 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel';
async function touch(session: CDPSession, type: Touch, ...touchPoints: Point[]) {
  await session.send('Input.dispatchTouchEvent', { type, touchPoints });
}
async function bounds(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  await settleLayout(locator.page());
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('Touch target has no visible bounds');
  return rect;
}
async function fittedCanvas(page: Page) {
  await button(page, 'Вписать кадр').tap();
  const canvas = page.locator('.image-viewport canvas').first();
  const rect = await bounds(canvas);
  const scale = Math.min(rect.width / 640, rect.height / 360, 1);
  await expect(page.locator('.image-viewport .toolbar .badge')).toHaveText(`${Math.round(scale * 100)}%`);
  const point = (x: number, y: number, id = 1): Point => ({
    x: Math.round(rect.x + (rect.width - 640 * scale) / 2 + x * scale),
    y: Math.round(rect.y + (rect.height - 360 * scale) / 2 + y * scale),
    id,
  });
  return { canvas, rect, scale, point };
}

test('tablet sidebar boundary resizes with a completed horizontal touch gesture', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openFixture(page, 'dashboard');
  const handle = page.getByRole('separator', { name: 'Ширина боковой панели' });
  const rect = await bounds(handle);
  expect(rect.width).toBeGreaterThanOrEqual(44);
  const session = await context.newCDPSession(page);
  const from = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2), id: 1 };
  await touch(session, 'touchStart', from);
  await touch(session, 'touchMove', { ...from, x: from.x + 40 });
  await touch(session, 'touchMove', { ...from, x: from.x + 112 });
  await touch(session, 'touchEnd');
  await expect(handle).toHaveAttribute('aria-valuenow', '304');
  await expect.poll(() => measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
  await session.detach();
});

test('single-finger vertex drag saves image coordinates, toolbar does not cover the fitted frame', async ({ page, context }) => {
  await openLabeler(page);
  await page.getByRole('button', { name: /Зона #1/ }).tap();
  const coordinates = page.locator('.geometry-vertex-fields');
  await coordinates.locator('summary').tap();
  await expect(coordinates.getByRole('spinbutton', { name: 'X, пиксели' })).toHaveValue('60');
  await expect(coordinates.getByRole('spinbutton', { name: 'Y, пиксели' })).toHaveValue('120');
  const { canvas, rect, scale, point } = await fittedCanvas(page);
  await expect(canvas).toBeInViewport({ ratio: 1 });
  const toolbar = await page.locator('.image-viewport .toolbar').boundingBox();
  expect(toolbar!.y + toolbar!.height).toBeLessThanOrEqual(rect.y);
  const session = await context.newCDPSession(page);
  const from = point(60, 120), to = point(90, 90);
  await touch(session, 'touchStart', from);
  await touch(session, 'touchMove', { ...from, x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
  // Fractional live coordinates must not resize the frame during a gesture.
  await settleLayout(page);
  expect(await canvas.boundingBox()).toEqual(rect);
  await touch(session, 'touchMove', to);
  await touch(session, 'touchEnd');
  await settleLayout(page);
  expect(await canvas.boundingBox()).toEqual(rect);
  const saving = page.waitForResponse(response => response.url().endsWith('/api/v1/zones/1') && response.request().method() === 'PUT');
  await button(page, 'Сохранить зону').tap();
  const result = await saving;
  expect(result.ok()).toBeTruthy();
  const polygon = result.request().postDataJSON().image_polygon as number[][];
  expect(Math.abs(polygon[0][0] - 90)).toBeLessThanOrEqual(2 / scale);
  expect(Math.abs(polygon[0][1] - 90)).toBeLessThanOrEqual(2 / scale);
  expect(polygon.slice(1, 4)).toEqual([[280, 120], [280, 320], [60, 320]]);
  await session.detach();
});

test('pinch over a vertex zooms without editing it, survives rotation and recovers after cancel', async ({ page, context }) => {
  await openLabeler(page);
  await page.getByRole('button', { name: /Зона #1/ }).tap();
  const { point, rect, scale } = await fittedCanvas(page);
  const session = await context.newCDPSession(page);
  const a = point(60, 120, 1), b = point(260, 120, 2);
  const a2 = { ...a, x: Math.max(Math.ceil(rect.x) + 4, a.x - 12), y: a.y + 12 };
  const b2 = { ...b, x: b.x + 48, y: b.y + 12 };
  // Start with a finger ON the draggable vertex, then add the second finger.
  await touch(session, 'touchStart', a);
  await touch(session, 'touchStart', a, b);
  await touch(session, 'touchMove', a2, b2);
  const badge = page.locator('.image-viewport .toolbar .badge');
  const expected = Math.round(scale * Math.hypot(a2.x - b2.x, a2.y - b2.y) / Math.hypot(a.x - b.x, a.y - b.y) * 100);
  await expect.poll(async () => Math.abs(parseInt(await badge.innerText()) - expected)).toBeLessThanOrEqual(1);
  await touch(session, 'touchCancel');
  await expect(page.locator('.geometry-vertex-fields input[name="x"]')).toHaveValue('60');
  await expect(page.locator('.geometry-vertex-fields input[name="y"]')).toHaveValue('120');
  const zoom = await badge.innerText();
  expect(Math.abs(parseInt(zoom) - expected)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 844, height: 390 });
  await settleLayout(page);
  await expect(badge).toHaveText(zoom);
  await expect.poll(() => measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
  // A completed pinch must not leave the canvas stuck in gesture mode.
  await page.setViewportSize({ width: 360, height: 800 });
  const fitted = await fittedCanvas(page);
  const untouched = fitted.point(60, 120), moved = fitted.point(90, 90);
  // CDP touchMove with an omitted ID leaves that touch active; touchEnd
  // releases all points. Exercise partial release/cancellation explicitly
  // with DOM TouchEvents before returning to real browser touch input.
  const fittedZoom = await badge.innerText();
  await fitted.canvas.evaluate((canvas, { a, b }) => {
    const makeTouch = (point: Point) => new Touch({ identifier: point.id, target: canvas, clientX: point.x, clientY: point.y });
    const emit = (type: string, active: Point[], changed: Point[]) => canvas.dispatchEvent(new TouchEvent(type, {
      bubbles: true, cancelable: true, touches: active.map(makeTouch), targetTouches: active.map(makeTouch), changedTouches: changed.map(makeTouch),
    }));
    for (const release of ['touchend', 'touchcancel']) {
      emit('touchstart', [a], [a]);
      emit('touchstart', [a, b], [b]);
      emit(release, [a], [b]);
      const next = { ...a, x: a.x + 28 };
      emit('touchmove', [next], [next]);
      emit('touchend', [], [next]);
    }
  }, { a: untouched, b: fitted.point(260, 120, 2) });
  await expect(badge).toHaveText(fittedZoom);
  await expect(page.locator('.geometry-vertex-fields input[name="x"]')).toHaveValue('60');
  await expect(page.locator('.geometry-vertex-fields input[name="y"]')).toHaveValue('120');
  await touch(session, 'touchStart', untouched);
  await touch(session, 'touchMove', moved);
  await touch(session, 'touchEnd');
  const saving = page.waitForResponse(r => r.url().endsWith('/api/v1/zones/1') && r.request().method() === 'PUT');
  await button(page, 'Сохранить зону').tap();
  const result = await saving;
  expect(result.ok()).toBeTruthy();
  const polygon = result.request().postDataJSON().image_polygon as number[][];
  expect(Math.abs(polygon[0][0] - 90)).toBeLessThanOrEqual(2 / fitted.scale);
  expect(Math.abs(polygon[0][1] - 90)).toBeLessThanOrEqual(2 / fitted.scale);
  expect(polygon.slice(1, 4)).toEqual([[280, 120], [280, 320], [60, 320]]);
  await session.detach();
});

test('pinch in drawing mode does not add points, and subsequent taps work', async ({ page, context }) => {
  await openLabeler(page);
  await button(page, 'Новая зона').tap();
  await expect(page.getByText('Укажите четыре угла контура (0/4).')).toBeVisible();
  const { point } = await fittedCanvas(page);
  const session = await context.newCDPSession(page);
  const a = point(200, 90, 1), b = point(430, 220, 2);
  await touch(session, 'touchStart', a);
  await touch(session, 'touchStart', a, b);
  await touch(session, 'touchMove', { ...a, x: a.x - 16 }, { ...b, x: b.x + 16 });
  await touch(session, 'touchEnd');
  await expect(page.getByText('Укажите четыре угла контура (0/4).')).toBeVisible();
  const fitted = await fittedCanvas(page);
  const next = fitted.point(100, 90);
  await page.touchscreen.tap(next.x, next.y);
  await expect(page.getByText('Укажите четыре угла контура (1/4).')).toBeVisible();
  await session.detach();
});

test('coarse pointer controls and native horizontal registry scrolling work in landscape', async ({ page, context }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openLabeler(page);
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBeTruthy();
  for (const name of ['Увеличить масштаб', 'Уменьшить масштаб', 'Вписать кадр', 'Новая зона']) {
    const rect = await button(page, name).boundingBox();
    expect(rect!.width, name).toBeGreaterThanOrEqual(44);
    expect(rect!.height, name).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({ width: 360, height: 800 });
  await openFixture(page, 'users');
  const scroller = page.locator('.registry-table-scroll').first();
  const rect = await bounds(scroller);
  expect(await scroller.evaluate(node => node.scrollWidth > node.clientWidth)).toBeTruthy();
  const session = await context.newCDPSession(page);
  const start = { x: rect.x + rect.width - 22, y: rect.y + 90, id: 1 };
  await touch(session, 'touchStart', start);
  for (let i = 1; i <= 5; i++) await touch(session, 'touchMove', { ...start, x: start.x - i * 32 });
  await touch(session, 'touchEnd');
  await expect.poll(() => scroller.evaluate(node => node.scrollLeft)).toBeGreaterThan(40);
  await expect.poll(() => measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
  await session.detach();
});

test('zoomed detection comparison supports synchronized native touch panning', async ({ page, context }) => {
  await screens['detection-compare'](page);
  const compare = page.getByRole('region', { name: 'Сравнение распознаваний' });
  for (let i = 0; i < 4; i++) await compare.getByRole('button', { name: 'Увеличить масштаб' }).tap();
  const panes = compare.locator('.detection-viewport-frame');
  const rect = await bounds(panes.first());
  const session = await context.newCDPSession(page);
  const start = { x: rect.x + rect.width - 25, y: rect.y + rect.height / 2, id: 1 };
  await touch(session, 'touchStart', start);
  for (let i = 1; i <= 5; i++) await touch(session, 'touchMove', { ...start, x: start.x - i * 24 });
  await touch(session, 'touchEnd');
  await expect.poll(() => panes.first().evaluate(node => node.scrollLeft)).toBeGreaterThan(40);
  await expect.poll(async () => {
    const ratios = await panes.evaluateAll(nodes => nodes.map(node => node.scrollLeft / (node.scrollWidth - node.clientWidth)));
    return Math.abs(ratios[0] - ratios[1]);
  }).toBeLessThan(.04);
  await session.detach();
});
