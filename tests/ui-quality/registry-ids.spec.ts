import { test, expect, openFixture, button } from './fixtures';

test('registry IDs find camera 27 independently of its title and sort numerically', async ({ page }) => {
  await page.route(url => url.pathname.endsWith('/cameras'), async route => {
    const response = await route.fetch();
    const cameras = await response.json();
    await route.fulfill({ json: cameras.map((camera: { camera_id: number }) =>
      camera.camera_id === 27 ? { ...camera, title: 'Въезд' } : camera) });
  });
  await openFixture(page, 'cameras');
  const rows = page.locator('[data-camera-id]');
  const sort = page.getByLabel('Сортировка камер');
  await sort.selectOption('id-desc');
  await expect(rows.first()).toHaveAttribute('data-camera-id', '57');
  await sort.selectOption('id');
  await expect(rows.nth(1)).toHaveAttribute('data-camera-id', '2');
  const search = page.getByRole('textbox', { name: 'Поиск камер' });
  for (const query of ['27', '#27', 'ID 27']) {
    await search.fill(query);
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/cameras'));
    await button(page, 'Применить').click();
    await response;
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveText('Въезд');
    await expect(page.getByRole('rowheader')).toContainText('#27');
  }
});

test('quick navigation opens camera by ID', async ({ page }) => {
  await openFixture(page, 'dashboard');
  await page.keyboard.press('Control+k');
  const input = page.getByRole('textbox', { name: 'Поиск по разделам' });
  await input.fill('камера №27');
  await input.press('Enter');
  await expect(page.getByRole('region', { name: 'Карточка камеры Камера 27' })).toBeVisible();
});
