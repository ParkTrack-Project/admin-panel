import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { test, expect, button, openFixture, openLabeler, openReview, waitForRoute, measureOverflow, settleLayout,
  type FixtureRoute } from './fixtures';

test('sign in, edit own profile by keyboard, preserve theme and confirm sign out', async ({ page }) => {
  await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Email' }).fill('smoke@example.test');
  await page.getByLabel('Пароль', { exact: true }).fill('wrong-fixture-password');
  await button(page, 'Войти').click();
  await expect(page.getByRole('alert')).toContainText('Неверный логин или пароль');
  await page.getByLabel('Пароль', { exact: true }).fill('smoke-password');
  await button(page, 'Войти').click();
  await waitForRoute(page, 'dashboard');

  await page.getByRole('link', { name: /Мой профиль/ }).click();
  await waitForRoute(page, 'profile');
  const name = page.getByRole('textbox', { name: 'Полное имя' });
  await name.fill('Администратор E2E');
  const profileSave = page.waitForResponse(response => response.url().endsWith('/api/v1/users/me') && response.request().method() === 'PUT');
  await name.press('Enter');
  expect((await profileSave).ok()).toBeTruthy();
  await expect(page.getByRole('link', { name: /Администратор E2E/ })).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue('Администратор E2E');

  await button(page, 'Включить тёмную тему').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await button(page, 'Выйти из аккаунта').click();
  const confirm = page.getByRole('dialog', { name: 'Выйти из аккаунта?' });
  await confirm.getByRole('button', { name: 'Остаться' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Профиль', exact: true })).toBeVisible();
  await button(page, 'Выйти из аккаунта').click();
  await confirm.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('camera pagination, mobile detail focus and Calib validation/persistence', async ({ page }) => {
  await openFixture(page, 'cameras');
  await button(page, 'Следующая страница').click();
  await expect(button(page, 'Камера 26')).toBeVisible();
  await button(page, 'Предыдущая страница').click();
  await expect(button(page, 'Камера 1')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, 'Камера 2').click();
  const details = page.getByRole('region', { name: 'Карточка камеры Камера 2' });
  await expect(details).toBeFocused();
  await details.getByRole('button', { name: 'Live — свежий кадр' }).click();
  await expect(details.getByRole('img', { name: 'Кадр камеры Камера 2' })).toBeVisible();
  await details.getByRole('button', { name: 'Редактировать камеру' }).click();
  await details.getByText('Расширенные настройки', { exact: true }).click();
  await details.getByRole('button', { name: 'Развернуть редактор JSON' }).click();
  const dialog = page.getByRole('dialog', { name: 'Редактор калибровки' });
  const draft = dialog.getByRole('textbox', { name: 'JSON калибровки' });
  await draft.fill('{invalid');
  await dialog.getByRole('button', { name: 'Применить' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Проверьте синтаксис JSON.');
  const calib = { fixture: true, image_width: 640 };
  await draft.fill(JSON.stringify(calib));
  await dialog.getByRole('button', { name: 'Применить' }).click();
  await expect(dialog).toBeHidden();
  const saving = page.waitForResponse(response => response.url().endsWith('/api/v1/cameras/2') && response.request().method() === 'PUT');
  await details.getByRole('button', { name: 'Сохранить настройки' }).click();
  const saved = await saving;
  expect(saved.ok()).toBeTruthy();
  expect(saved.request().postDataJSON().calib).toEqual(calib);
  await expect(details.getByRole('button', { name: 'Сохранить настройки' })).toBeDisabled();

  await openFixture(page, 'cameras');
  await button(page, 'Камера 2').click();
  await details.getByRole('button', { name: 'Редактировать камеру' }).click();
  await details.getByText('Расширенные настройки', { exact: true }).click();
  expect(JSON.parse(await details.getByRole('textbox', { name: 'Калибровка (Calib, JSON)' }).inputValue())).toEqual(calib);
});

test('labeler edits zones, keeps manual zoom during resizing and accepts the same file twice', async ({ page }) => {
  await openLabeler(page);
  const zones = page.getByRole('complementary', { name: 'Зоны и свойства' });
  await zones.getByRole('button', { name: /Зона #1/ }).click();
  await expect(zones.getByRole('heading', { name: 'Зона #1' })).toBeVisible();
  await zones.getByRole('button', { name: 'Свернуть список зон' }).click();
  await expect(zones.getByRole('button', { name: /Зона #2/ })).toHaveCount(0);
  await zones.getByRole('button', { name: 'Развернуть список зон' }).click();
  await expect(zones.getByRole('button', { name: /Зона #2/ })).toBeVisible();
  await zones.getByRole('spinbutton', { name: 'Вместимость' }).fill('11');
  const saving = page.waitForResponse(response => response.url().endsWith('/api/v1/zones/1') && response.request().method() === 'PUT');
  await zones.getByRole('button', { name: 'Сохранить зону' }).click();
  expect((await saving).ok()).toBeTruthy();
  await expect(zones.getByRole('button', { name: /Зона #1.*11 мест/ })).toBeVisible();
  await zones.getByRole('button', { name: 'Закрыть настройки зоны' }).click();

  const badge = page.locator('.image-viewport .toolbar .badge');
  await button(page, 'Вписать кадр').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => parseInt((await badge.textContent()) ?? '0')).toBeLessThan(65);
  await button(page, 'Увеличить масштаб').click();
  const manualScale = await badge.textContent();
  await page.setViewportSize({ width: 320, height: 844 });
  await settleLayout(page);
  await expect(badge).toHaveText(manualScale!);
  await expect.poll(() => measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
  await expect(page.locator('.labeler-imagebar')).toBeVisible();

  const file = page.locator('input[type=file]');
  await file.focus();
  await expect(file).toBeFocused();
  const image = { name: 'fixture.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="gray"/></svg>') };
  for (let pick = 0; pick < 2; pick++) {
    await file.setInputFiles(image);
    await expect(file).toHaveValue('');
    await expect(page.getByText('Файл изображения открыт.', { exact: true }).last()).toBeVisible();
  }
});

test('mobile feedback filters and bulk read/unread/delete with confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFixture(page, 'quality');
  const filter = page.getByRole('button', { name: /^Фильтры/ });
  await expect(filter).toHaveAttribute('aria-expanded', 'false');
  await filter.click();
  await page.getByRole('combobox', { name: 'Прочитанность' }).selectOption('false');
  await button(page, 'Применить').click();
  const registry = page.locator('.admin-registry');
  await expect(registry.locator('tbody tr')).toHaveCount(2);
  await expect(registry.locator('tr[data-unread="true"]')).toHaveCount(2);
  await registry.getByRole('checkbox', { name: 'Выбрать все результаты' }).check();
  await button(page, 'Пометить прочитанным').click();
  await expect(registry.locator('tbody tr')).toHaveCount(0);
  await page.getByRole('button', { name: /^Фильтры/ }).click();
  await button(page, 'Сбросить').click();
  const rowCheck = registry.getByRole('checkbox', { name: 'Выбрать запись #3' });
  await rowCheck.check();
  await button(page, 'Пометить непрочитанным').click();
  await expect(registry.locator('tr[data-unread="true"]')).toHaveCount(1);
  await rowCheck.check();
  await button(page, 'Удалить').click();
  const confirm = page.getByRole('dialog', { name: 'Удалить выбранные оценки?' });
  await confirm.getByRole('button', { name: 'Отмена' }).click();
  await expect(rowCheck).toBeVisible();
  await button(page, 'Удалить').click();
  await confirm.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(rowCheck).toHaveCount(0);
});

test('detection review saves editable rating and downloads all artifact bytes', async ({ page }) => {
  const storageRequests: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/__smoke/storage/999/')) storageRequests.push(request.url());
  });
  const review = await openReview(page);
  const frame = review.locator('.detection-review-media img').first();
  await expect(frame).toHaveAttribute('src', /\/__smoke\/storage\/999\/raw\.svg$/);
  await expect.poll(() => frame.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
  await review.getByRole('button', { name: 'С разметкой', exact: true }).click();
  await expect(frame).toHaveAttribute('src', /\/__smoke\/storage\/999\/annotated\.svg$/);
  await expect.poll(() => frame.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
  await review.getByRole('combobox', { name: 'Оценка', exact: true }).selectOption('incorrect');
  await review.getByRole('spinbutton', { name: 'Ожидается занято' }).fill('4');
  await review.getByRole('spinbutton', { name: 'Ожидается свободно' }).fill('6');
  await review.getByRole('textbox', { name: 'Комментарий' }).fill('E2E оценка');
  const saving = page.waitForResponse(response => response.url().endsWith('/detections/999/my-feedback') && response.request().method() === 'PUT');
  await review.getByRole('button', { name: 'Сохранить оценку' }).click();
  const saved = await saving;
  expect(saved.ok()).toBeTruthy();
  expect(saved.request().postDataJSON()).toMatchObject({ rating: 'incorrect', expected_occupied_count: 4, expected_free_count: 6, comment: 'E2E оценка' });
  await expect(review.getByRole('button', { name: 'Сохранить оценку' })).toBeEnabled();

  const menu = review.locator('details.artifact-menu');
  await menu.locator('summary').click();
  const files: Uint8Array[] = [];
  for (const name of ['Исходный кадр', 'Кадр с разметкой', 'Метки YOLO', 'Все три файла (ZIP)']) {
    const started = page.waitForEvent('download');
    await menu.getByRole('button', { name, exact: true }).click();
    const download = await started;
    expect(await download.failure()).toBeNull();
    files.push(await readFile(await download.path()));
  }
  expect(strFromU8(files[0])).toContain('#999 raw');
  expect(strFromU8(files[1])).toContain('#999 annotated');
  expect(strFromU8(files[2])).toBe('0 0.5 0.5 0.2 0.2\n');
  const archive = unzipSync(files[3]);
  expect(Object.keys(archive).sort()).toEqual(['annotated.svg', 'labels.txt', 'raw.svg']);
  expect(Buffer.from(archive['raw.svg'])).toEqual(Buffer.from(files[0]));
  expect(Buffer.from(archive['annotated.svg'])).toEqual(Buffer.from(files[1]));
  expect(Buffer.from(archive['labels.txt'])).toEqual(Buffer.from(files[2]));
  for (const file of ['raw.svg', 'annotated.svg', 'labels.txt']) expect(storageRequests.some(url => url.endsWith(`/${file}`))).toBeTruthy();
});

test('selected detections can be compared and added to a named list', async ({ page }) => {
  await openFixture(page, 'quality');
  await button(page, 'Ошибочные распознавания').click();
  const registry = page.locator('.admin-registry');
  for (const id of ['#1000', '#999']) {
    await registry.getByRole('row').filter({ has: button(page, id) }).getByRole('checkbox').check();
  }
  await button(page, 'Сравнить детекции').click();
  const compare = page.getByRole('region', { name: 'Сравнение распознаваний' });
  await expect(compare.locator('img')).toHaveCount(2);
  for (const id of [1000, 999]) await expect(compare.locator(`img[src$="/storage/${id}/raw.svg"]`)).toBeVisible();
  const variant = compare.getByRole('button', { name: 'С разметкой', exact: true }).first();
  await variant.focus();
  await variant.press('Enter');
  await expect(variant).toBeFocused();
  await expect(variant).toHaveAttribute('aria-pressed', 'true');
  await expect(compare.locator('img')).toHaveCount(2);
  await page.getByRole('button', { name: /^В мои списки/ }).click();
  const picker = page.getByRole('dialog', { name: 'Добавить в мои списки' });
  await expect(picker.getByRole('checkbox', { name: /Проверка \(уже в списке: 2\/2\)/ })).toBeVisible();
  await picker.getByRole('textbox', { name: 'Название нового списка' }).fill('Список E2E');
  await picker.getByRole('textbox', { name: 'Описание нового списка' }).fill('Описание E2E');
  await picker.getByRole('button', { name: 'Добавить' }).click();
  await expect(picker).toBeHidden();
  await compare.getByRole('button', { name: 'Убрать #1000 из выбранных' }).click();
  await expect(compare).toBeHidden();
  await registry.getByRole('row').filter({ has: button(page, '#1000') }).getByRole('checkbox').check();
  await expect(compare).toBeHidden();
  await page.getByRole('link', { name: 'Мои списки', exact: true }).click();
  await page.getByRole('link', { name: 'Список E2E', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Список E2E' })).toBeVisible();
  await expect(page.getByRole('paragraph').filter({ hasText: /^Описание E2E$/ })).toBeVisible();
  await expect(button(page, '#1000')).toBeVisible();
  await expect(button(page, '#999')).toBeVisible();
});

test('camera creation opens the saved card even when previous registry filters exclude it', async ({ page }) => {
  await openFixture(page, 'cameras');
  await page.getByRole('textbox', { name: 'Поиск камер' }).fill('Камера 1');
  await button(page, 'Применить').click();
  await expect(button(page, 'Камера 2')).toBeHidden();
  await button(page, 'Добавить камеру').click();
  await page.getByRole('textbox', { name: 'Название камеры' }).fill('Новая камера E2E');
  await page.getByRole('textbox', { name: 'Источник видеопотока' }).fill(new URL('/__smoke/legacy-snapshot', page.url()).href);
  await expect(page.getByText(/Определено автоматически:/)).toBeVisible();
  await button(page, 'Создать').click();
  await expect(page).toHaveURL(/#\/cameras\?cameraId=58$/);
  await expect(page.getByRole('region', { name: 'Карточка камеры Новая камера E2E' })).toBeVisible();
  await button(page, 'К списку камер').click();
  await expect(page.getByRole('textbox', { name: 'Поиск камер' })).toHaveValue('Камера 1');
  await expect(button(page, 'Камера 1')).toBeVisible();
  await expect(button(page, 'Новая камера E2E')).toBeHidden();
});

test('camera fullscreen failure is visible in the active overview panel', async ({ page }) => {
  await openFixture(page, 'cameras');
  await button(page, 'Камера 2').click();
  const panel = page.getByRole('region', { name: 'Карточка камеры Камера 2' });
  await panel.getByRole('button', { name: 'Live — свежий кадр' }).click();
  await expect(panel.getByRole('img', { name: 'Кадр камеры Камера 2' })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { configurable: true,
      value: () => Promise.reject(new DOMException('Test fullscreen unavailable', 'NotAllowedError')) });
  });
  await panel.getByRole('button', { name: 'Открыть кадр на весь экран' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Не удалось открыть кадр на весь экран.');
  await expect(panel.getByRole('img', { name: 'Кадр камеры Камера 2' })).toBeVisible();
});

test('feedback author opens profile, parking-only role cannot open cameras or quality', async ({ page }) => {
  await openFixture(page, 'quality');
  await page.getByRole('link', { name: 'Тестовый оператор', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Профиль пользователя' })).toBeVisible();
  await openFixture(page, 'zones', 'parking');
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  for (const name of ['Камеры', 'Качество', 'Аналитика', 'Мои списки']) {
    await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
  }
  await expect(nav.getByRole('link', { name: 'Парковки', exact: true })).toBeVisible();
  for (const route of ['cameras', 'quality']) {
    await page.goto(`/#/${route}`);
    await expect(page.getByRole('heading', { name: 'Доступ ограничен' })).toBeVisible();
  }
  await page.getByRole('link', { name: /Мой профиль/ }).click();
  await expect(page.getByRole('textbox', { name: 'Полное имя' })).toHaveValue('Тестовый сотрудник парковок');
  await page.getByRole('textbox', { name: 'Полное имя' }).fill('Сотрудник E2E');
  await button(page, 'Сохранить профиль').click();
  await expect(page.getByRole('link', { name: /Сотрудник E2E/ })).toBeVisible();
});

test('mobile navigation closes with Escape and restores keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFixture(page, 'quality');
  const toggle = button(page, 'Открыть меню');
  await toggle.click();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
});

test('verified registry layouts keep horizontal overflow inside table scrollers', async ({ page }) => {
  test.setTimeout(120_000);
  const routes: FixtureRoute[] = ['quality', 'cameras', 'users', 'partners', 'detection-lists', 'zones'];
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) await test.step(`${route} — ${width}px`, async () => {
      await openFixture(page, route);
      await settleLayout(page);
      await expect.poll(() => measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
    });
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await openFixture(page, 'quality');
  await expect.poll(() => measureOverflow(page)).toEqual({ documentPx: 0, mainPx: 0, labelerPx: 0 });
});
