import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { test, expect, button, openFixture, openReview } from './fixtures';

test('stored camera modes and labeler use the exact cross-origin storage URLs without CORS or API authorization', async ({ page }) => {
  const origin = 'https://artifacts.parktrack.test';
  const raw = `${origin}/stored/raw.svg?signature=raw%2Fframe&expires=42`;
  const annotated = `${origin}/stored/annotated.svg?signature=marked%2Fframe&expires=42`;
  const requests: Array<{ url: string; authorization?: string; mode?: string }> = [];
  const obsoleteRequests: string[] = [];
  const detailsRequests: string[] = [];
  await page.addInitScript(() => {
    const drawn = new Set<string>();
    Object.defineProperty(window, '__storageDrawnImages', { value: drawn });
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (image: CanvasImageSource, ...coordinates: number[]) {
      if (image instanceof HTMLImageElement) drawn.add(image.src);
      Reflect.apply(drawImage, this, [image, ...coordinates]);
    };
  });
  page.on('request', request => {
    const url = new URL(request.url());
    if (/\/admin\/analytics\/detections\/[^/]+\/(snapshot|labels)$/.test(url.pathname)) obsoleteRequests.push(request.url());
    if (/\/admin\/analytics\/detections\/[^/]+$/.test(url.pathname)) detailsRequests.push(request.url());
  });
  await page.route(url => url.pathname.endsWith('/admin/analytics/cameras/1/detections') && url.searchParams.get('limit') === '1', async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.items[0] = { ...data.items[0], raw_snapshot_url: raw, annotated_snapshot_url: annotated };
    await route.fulfill({ response, json: data });
  });
  await page.route(`${origin}/**`, async route => {
    const request = route.request();
    const headers = await request.allHeaders();
    requests.push({ url: request.url(), authorization: headers.authorization, mode: headers['sec-fetch-mode'] });
    expect([raw, annotated]).toContain(request.url());
    await route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${request.url() === annotated ? 'green' : 'blue'}"/></svg>` });
  });

  await openFixture(page, 'cameras');
  await button(page, 'Камера 1').click();
  const panel = page.getByRole('region', { name: 'Карточка камеры Камера 1' });
  const image = panel.getByRole('img', { name: 'Кадр камеры Камера 1' });
  const modes = panel.getByRole('group', { name: 'Режим просмотра кадра' });
  const expectFrame = async (url: string) => {
    await expect(image).toHaveAttribute('src', url);
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
  };
  await modes.getByRole('button', { name: 'Снимок с разметкой' }).click();
  await expectFrame(annotated);
  await modes.getByRole('button', { name: 'Снимок без разметки' }).click();
  await expectFrame(raw);
  const live = page.waitForResponse(response => response.url().endsWith('/admin/cameras/1/snapshot'));
  await modes.getByRole('button', { name: 'Live — свежий кадр' }).click();
  expect((await live).ok()).toBeTruthy();
  await expect(image).toHaveAttribute('src', /^blob:/);

  await button(page, 'Открыть разметчик').click();
  const labelerModes = page.getByRole('group', { name: 'Источник кадра для разметки' });
  await expect(labelerModes).toBeVisible();
  await expect(page.locator('.image-viewport canvas').first()).toBeVisible();
  const drawn = (url: string) => page.evaluate(src => (window as Window & { __storageDrawnImages?: Set<string> }).__storageDrawnImages?.has(src) ?? false, url);
  await expect.poll(() => drawn(annotated)).toBe(true);
  await labelerModes.getByRole('button', { name: 'Снимок без разметки' }).click();
  await expect.poll(() => drawn(raw)).toBe(true);
  await expect(button(page, 'Обновить кадр')).toBeEnabled();
  await expect(page.locator('.labeler-snapshot-error')).toHaveCount(0);
  await expect(button(page, 'Новая зона')).toBeEnabled();

  expect(requests.some(request => request.url === annotated)).toBeTruthy();
  expect(requests.some(request => request.url === raw)).toBeTruthy();
  expect(requests.every(request => request.authorization === undefined)).toBeTruthy();
  expect(requests.every(request => request.mode === undefined || request.mode === 'no-cors')).toBeTruthy();
  expect(obsoleteRequests).toEqual([]);
  expect(detailsRequests).toEqual([]);
});

test('failed stored image shows an error and refresh uses a new published URL instead of the old API', async ({ page }) => {
  const origin = 'https://artifacts.parktrack.test';
  const oldUrl = `${origin}/expired.svg`, newUrl = `${origin}/current.svg`;
  let expired = true;
  await page.route(url => url.pathname.endsWith('/admin/analytics/cameras/1/detections') && url.searchParams.get('limit') === '1', async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.items[0].annotated_snapshot_url = expired ? oldUrl : newUrl;
    await route.fulfill({ response, json: data });
  });
  await page.route(`${origin}/**`, route => route.request().url() === oldUrl
    ? route.fulfill({ status: 403, body: 'Expired' })
    : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="green"/></svg>' }));
  await openFixture(page, 'cameras');
  await button(page, 'Камера 1').click();
  const panel = page.getByRole('region', { name: 'Карточка камеры Камера 1' });
  await expect(panel.getByRole('status').filter({ hasText: 'Не удалось загрузить изображение' })).toBeVisible();
  expired = false;
  await panel.getByRole('button', { name: 'Обновить кадр' }).click();
  const image = panel.getByRole('img', { name: 'Кадр камеры Камера 1' });
  await expect(image).toHaveAttribute('src', newUrl);
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
});

for (const metadataFallback of [false, true]) test(`review and ZIP downloads preserve published cross-origin artifacts (${metadataFallback ? 'one link from detail metadata' : 'all links from the list'})`, async ({ page }) => {
  const origin = 'https://artifacts.parktrack.test';
  const files = {
    'raw.svg': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="blue"/></svg>'),
    'annotated.svg': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="green"/></svg>'),
    'labels.txt': Buffer.from('0 0.5 0.5 0.2 0.2\r\n')
  };
  const link = (name: keyof typeof files) => `${origin}/999/${name}?signature=abc%2Fdef`;
  const requestedDownloads: string[] = [];
  let detailRequests = 0;
  await page.route(url => url.pathname.endsWith('/admin/analytics/feedback'), async route => {
    const response = await route.fetch();
    const data = await response.json();
    for (const row of data.items) {
      if (row.detection?.detection_run_id !== 999) continue;
      Object.assign(row.detection, { raw_snapshot_url: link('raw.svg'),
        annotated_snapshot_url: metadataFallback ? undefined : link('annotated.svg'), yolo_labels_url: link('labels.txt') });
    }
    await route.fulfill({ response, json: data });
  });
  await page.route(url => url.pathname.endsWith('/admin/analytics/detections/999'), async route => {
    detailRequests += 1;
    const response = await route.fetch();
    const data = await response.json();
    data.annotated_snapshot_url = link('annotated.svg');
    delete data.raw_snapshot_url;
    delete data.yolo_labels_url;
    await route.fulfill({ response, json: data });
  });
  await page.route(`${origin}/**`, async route => {
    const request = route.request();
    const headers = await request.allHeaders();
    expect(headers.authorization).toBeUndefined();
    const name = (new URL(request.url()).pathname.split('/').pop()) as keyof typeof files;
    expect(request.url()).toBe(link(name));
    expect(Object.keys(files)).toContain(name);
    const isDownload = request.resourceType() === 'fetch';
    if (isDownload) requestedDownloads.push(request.url());
    await route.fulfill({ contentType: name.endsWith('.txt') ? 'text/plain' : 'image/svg+xml',
      headers: isDownload ? { 'Access-Control-Allow-Origin': '*' } : {}, body: files[name] });
  });
  const review = await openReview(page);
  const frame = review.locator('.detection-review-media img').first();
  await expect(frame).toHaveAttribute('src', link('raw.svg'));
  await expect.poll(() => frame.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
  await review.getByRole('button', { name: 'С разметкой', exact: true }).click();
  await expect(frame).toHaveAttribute('src', link('annotated.svg'));
  await expect.poll(() => frame.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);

  const menu = review.locator('details.artifact-menu');
  await menu.locator('summary').click();
  const started = page.waitForEvent('download');
  await menu.getByRole('button', { name: 'Все три файла (ZIP)', exact: true }).click();
  const download = await started;
  expect(await download.failure()).toBeNull();
  const archive = unzipSync(new Uint8Array(await readFile(await download.path())));
  expect(Object.keys(archive).sort()).toEqual(Object.keys(files).sort());
  for (const [name, bytes] of Object.entries(files)) expect(Buffer.from(archive[name])).toEqual(bytes);
  expect(requestedDownloads).toEqual(Object.keys(files).map(name => link(name as keyof typeof files)));
  if (metadataFallback) expect(detailRequests).toBeGreaterThan(0);
  else expect(detailRequests).toBe(0);
});
