import { test, expect, button, openLabeler, waitForRoute, settleLayout, measureOverflow } from './fixtures';

// Portable mobile context for both Chromium and WebKit. Only the Chromium
// touch suite uses CDP for multi-finger input.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

test('mobile viewport permits browser zoom and form submission after keyboard-height reflow', async ({ page }) => {
  await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
  const meta = await page.locator('meta[name="viewport"]').getAttribute('content');
  expect(meta).not.toMatch(/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(?:\.0)?(?:,|$)/i);
  expect(await page.evaluate(() => document.documentElement.clientWidth)).toBe(390);
  const email = page.getByRole('textbox', { name: 'Email' });
  await email.tap();
  await email.fill('smoke@example.test');
  await page.getByLabel('Пароль', { exact: true }).fill('smoke-password');
  await page.setViewportSize({ width: 390, height: 420 });
  await settleLayout(page);
  const submit = button(page, 'Войти');
  await submit.tap();
  await waitForRoute(page, 'dashboard');
  await page.setViewportSize({ width: 844, height: 390 });
  await settleLayout(page);
  await expect.poll(() => measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
});

test('mobile taps create draft vertices before and after rotation without a clipped toolbar', async ({ page }, info) => {
  await openLabeler(page);
  await button(page, 'Новая зона').tap();
  await expect(page.getByText('Укажите четыре угла контура (0/4).')).toBeVisible();
  const canvas = page.locator('.image-viewport canvas').first();
  for (const [index, viewport] of [{ width: 390, height: 844 }, { width: 844, height: 390 }].entries()) {
    await page.setViewportSize(viewport);
    await settleLayout(page);
    await button(page, 'Вписать кадр').tap();
    await canvas.scrollIntoViewIfNeeded();
    await settleLayout(page);
    const frame = await canvas.boundingBox();
    const toolbar = await page.locator('.image-viewport .toolbar').boundingBox();
    expect(frame).not.toBeNull();
    expect(toolbar!.y + toolbar!.height).toBeLessThanOrEqual(frame!.y);
    const scale = Math.min(frame!.width / 640, frame!.height / 360, 1);
    await expect(page.locator('.image-viewport .toolbar .badge')).toHaveText(`${Math.round(scale * 100)}%`);
    const x = frame!.x + (frame!.width - 640 * scale) / 2 + (100 + 300 * index) * scale;
    const y = frame!.y + (frame!.height - 360 * scale) / 2 + 120 * scale;
    await page.touchscreen.tap(Math.round(x), Math.round(y));
    await expect(page.getByText(`Укажите четыре угла контура (${index + 1}/4).`)).toBeVisible();
    await expect.poll(() => measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
    await info.attach(`labeler-${viewport.width}x${viewport.height}`, {
      body: await page.locator('.image-viewport').screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
});
