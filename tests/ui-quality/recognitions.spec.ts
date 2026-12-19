import { test, expect, openFixture } from './fixtures';

test('recognition viewer uses published URLs and persists feedback on the selected frame', async ({ page }) => {
  const obsolete: string[] = [];
  page.on('request', (request) => {
    if (/\/detections\/\d+\/(snapshot|labels)/.test(request.url())) obsolete.push(request.url());
  });
  await openFixture(page, 'analytics');
  const history = page.waitForRequest(
    (r) => r.url().includes('/cameras/1/detections?') && r.url().includes('group_by=observation'),
  );
  await page.getByRole('tab', { name: 'Распознавания' }).click();
  const query = new URL((await history).url()).searchParams;
  expect(query.get('sort')).toBe('asc');
  expect(query.get('from')).toMatch(/T21:00:00.000Z$/);
  const first = page.locator('.recognition-row .item').first();
  const id = (await first.innerText()).match(/#(\d+)/)?.[1];
  await first.click();
  const frame = page.getByAltText('Кадр распознавания');
  await expect(frame).toHaveAttribute('src', new RegExp('/storage/' + id + '/annotated.svg'));
  await page.keyboard.press('1');
  await expect(frame).toHaveAttribute('src', new RegExp('/storage/' + id + '/raw.svg'));
  await page.keyboard.press('f');
  await expect(page.getByLabel('Выйти из полноэкранного режима')).toBeVisible();
  await page.keyboard.press('Escape');
  const submit = page.locator('.eval .save');
  await expect(submit).toBeEnabled();
  await page.keyboard.press('4');
  await page.getByRole('spinbutton', { name: 'Ожидается занято' }).fill('2');
  await page.getByLabel('Тип ошибки').selectOption('false_negative_car');
  await page.getByPlaceholder('Добавьте комментарий…').fill('Проверка кадра');
  await page.getByRole('button', { name: 'В списки' }).click();
  const lists = page.getByRole('dialog', { name: 'Добавить в списки' });
  await lists.getByRole('checkbox', { name: 'Проверка' }).check();
  await lists.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('button', { name: 'В списки · 1' })).toBeVisible();
  await expect(page.getByPlaceholder('Добавьте комментарий…')).toHaveValue('Проверка кадра');
  const saved = page.waitForRequest(
    (r) => r.method() === 'PUT' && r.url().endsWith('/detections/' + id + '/my-feedback'),
  );
  await submit.click();
  expect((await saved).postDataJSON()).toMatchObject({
    rating: 'incorrect',
    error_type: 'false_negative_car',
    expected_occupied_count: 2,
    comment: 'Проверка кадра',
  });
  await expect(page.locator('.eval')).toContainText('Сохранено');
  await page.keyboard.press('ArrowRight');
  await expect(frame).not.toHaveAttribute('src', new RegExp('/storage/' + id + '/'));
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByPlaceholder('Добавьте комментарий…')).toHaveValue('Проверка кадра');
  await page.goBack();
  await expect(first).toBeVisible();
  await page.goForward();
  await expect(page.getByPlaceholder('Добавьте комментарий…')).toHaveValue('Проверка кадра');
  expect(obsolete).toEqual([]);
});

test('recognition viewer groups observations across cursor pages and exports a single frame', async ({ page }) => {
  await openFixture(page, 'analytics');
  await page.route('**/cameras/1/detections?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    params.delete('cursor');
    const url = route.request().url().split('?')[0] + '?' + params;
    const response = await route.fetch({ url });
    const item = (await response.json()).items[0];
    const next = new URL(route.request().url()).searchParams.has('cursor');
    const observation = {
      ...item, canonical_detection_run_id: item.detection_run_id, zone_ids: [1, 2],
      detection_run_id: next ? 4001 : item.detection_run_id, zone_id: next ? 2 : 1,
      occupied_count: next ? 9 : 3, free_count: next ? 1 : 7, capacity: 10,
    };
    await route.fulfill({ json: { items: [observation], has_more: !next, next_cursor: next ? null : 'next' } });
  });
  await page.getByRole('tab', { name: 'Распознавания' }).click();
  const rows = page.locator('.recognition-row .item');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('12 / 8');
  await rows.click();
  await page.getByRole('button', { name: /По парковкам/ }).click();
  await expect(page.locator('.parking-breakdown .parking-stat')).toHaveCount(2);
  await page.getByRole('button', { name: 'Скачать кадр' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Все 3 файла/ }).click();
  expect((await download).suggestedFilename()).toBe('recognitions.zip');
});

test('recognition pagination accepts a distant page before the last cursor is known', async ({ page }) => {
  await openFixture(page, 'analytics');
  const offsets: number[] = [];
  await page.route('**/cameras/1/detections?*', async route => {
    const offset = Number(new URL(route.request().url()).searchParams.get('cursor'));
    offsets.push(offset);
    const items = Array.from({ length: 100 }, (_, i) => ({
      camera_id: 1, zone_id: 1, detection_run_id: offset + i + 1, status: 'success',
      observed_at: new Date(Date.UTC(2026, 5, 1, 0, 0, offset + i)).toISOString(),
    }));
    const more = offset < 900;
    await route.fulfill({ json: { items, has_more: more, next_cursor: more ? String(offset + 100) : null } });
  });
  await page.getByRole('tab', { name: 'Распознавания' }).click();
  const pager = page.getByRole('navigation', { name: 'Страницы распознаваний' });
  await expect(page.locator('.found-count')).toContainText('Загружено · 100');
  await expect(pager.getByRole('button', { name: '10', exact: true })).toHaveCount(0);
  const jump = pager.getByRole('spinbutton');
  await expect(jump).not.toHaveAttribute('max');
  await jump.fill('100');
  await jump.press('Enter');
  await expect(pager.locator('[aria-current=page]')).toHaveText('100');
  await expect(page.locator('.recognition-row .item').first()).toContainText('#991');
  await expect(jump).toHaveAttribute('max', '100');
  await expect(pager.getByRole('button', { name: 'Далее' })).toBeDisabled();
  expect(offsets).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
  await pager.getByRole('button', { name: 'В начало' }).click();
  await expect(pager.getByRole('button', { name: '100' })).toBeVisible();
});
