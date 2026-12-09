import { test as base, expect, type Page, type APIRequestContext } from '@playwright/test';

export { expect };
export const FIXTURE_TIME = '2026-06-01T12:00:00.000Z';
export const fixtureRoutes = {
  dashboard: '#/', cameras: '#/cameras', zones: '#/zones', analytics: '#/analytics',
  quality: '#/quality', 'detection-lists': '#/detection-lists', lists: '#/detection-lists?listId=1',
  users: '#/users', partners: '#/partners', sources: '#/sources', profile: '#/profile'
} as const;
export type FixtureRoute = keyof typeof fixtureRoutes;

export async function resetFixture(request: APIRequestContext) {
  const health = await request.get('/__smoke/health');
  expect(health.ok()).toBeTruthy();
  expect(await health.json()).toEqual({ fixture: true, production: true });
  expect((await request.post('/__smoke/reset')).status()).toBe(204);
}

export async function isolatePage(page: Page, baseURL: string, failures: string[]) {
  const origin = new URL(baseURL).origin;
  await page.clock.setFixedTime(new Date(FIXTURE_TIME));
  // Never contact Dev, production, or external services from these synthetic tests.
  // An unavailable Yandex map is an intentional fixture state; no real map key is used.
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== origin) {
      if (url.hostname !== 'api-maps.yandex.ru') failures.push(`Unexpected external request: ${url.origin}${url.pathname}`);
      await route.abort();
      return;
    }
    await route.continue();
  });
  page.on('pageerror', error => failures.push(`Uncaught page error: ${error.message}`));
  page.on('response', response => {
    if (response.status() >= 500 || response.headers()['x-smoke-unmocked']) {
      const url = new URL(response.url());
      failures.push(`Fixture response ${response.status()}: ${url.pathname}`);
    }
  });
}

export const test = base.extend<{ fixtureFailures: string[] }>({
  fixtureFailures: [async ({ page, request, baseURL }, use) => {
    if (!baseURL) throw new Error('A local fixture baseURL is required');
    await resetFixture(request);
    const failures: string[] = [];
    await isolatePage(page, baseURL, failures);
    await use(failures);
    expect(failures, 'No uncaught React errors, missing fixture endpoints or external network calls').toEqual([]);
  }, { auto: true }]
});

export function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

export async function waitForRoute(page: Page, route: FixtureRoute) {
  await expect(page.getByRole('main')).toBeVisible();
  switch (route) {
    case 'dashboard':
      await expect(page.getByRole('heading', { name: 'Обзор', exact: true })).toBeVisible();
      await expect(page.locator('.dashboard-metric-grid')).toHaveAttribute('aria-busy', 'false');
      break;
    case 'cameras':
      await expect(button(page, 'Камера 1')).toBeVisible();
      break;
    case 'zones':
      await expect(page.getByRole('table', { name: 'Парковочные зоны' }).getByText('Зона #1', { exact: true })).toBeVisible();
      break;
    case 'analytics':
      await expect(page.locator('.analytics-result-title').first()).toBeVisible();
      break;
    case 'quality':
      await expect(button(page, '#999')).toBeVisible();
      break;
    case 'detection-lists':
      await expect(page.getByRole('link', { name: 'Проверка', exact: true })).toBeVisible();
      break;
    case 'lists':
      await expect(page.getByRole('heading', { name: 'Проверка', exact: true })).toBeVisible();
      await expect(button(page, '#999')).toBeVisible();
      break;
    case 'users':
      await expect(page.getByRole('row').filter({ hasText: 'Тестовый оператор' })).toBeVisible();
      break;
    case 'partners':
      await expect(page.getByRole('row').filter({ hasText: 'Тестовая организация' }).first()).toBeVisible();
      break;
    case 'sources':
      await expect(page.getByRole('row').filter({ hasText: 'Тестовый источник' })).toBeVisible();
      break;
    case 'profile':
      await expect(page.getByRole('textbox', { name: 'Полное имя' })).not.toHaveValue('');
      break;
  }
}

export async function openFixture(page: Page, route: FixtureRoute, role: 'admin' | 'parking' | 'viewer' = 'admin') {
  await page.goto(`/__smoke?page=${route}&role=${role}`);
  await page.waitForURL(url => url.pathname === '/' && url.hash === fixtureRoutes[route]);
  await waitForRoute(page, route);
}

export async function openLabeler(page: Page) {
  await openFixture(page, 'cameras');
  await button(page, 'Камера 1').click();
  await button(page, 'Открыть разметчик').click();
  await expect(page.getByRole('heading', { name: 'Парковочные зоны', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Зона #1/ })).toBeVisible();
  await button(page, 'Live — свежий кадр').click();
  await expect(page.locator('.image-viewport canvas').first()).toBeVisible();
  await expect(button(page, 'Новая зона')).toBeEnabled();
}

export async function openReview(page: Page) {
  await openFixture(page, 'quality');
  await button(page, '#999').click();
  const review = page.getByRole('region', { name: 'Просмотр распознавания' });
  await expect(review).toBeVisible();
  await expect(review.getByRole('button', { name: 'Сохранить оценку' })).toBeVisible();
  await expect(review.locator('.detection-review-media img').first()).toBeVisible();
  return review;
}

export async function settleLayout(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

export async function measureOverflow(page: Page) {
  return page.evaluate(() => {
    const overflow = (element: Element | null) => element ? Math.max(0, element.scrollWidth - element.clientWidth) : 0;
    const grid = document.querySelector('.legacy-labeler-grid:not([hidden])');
    return {
      documentPx: overflow(document.documentElement),
      mainPx: overflow(document.querySelector('main')),
      labelerPx: overflow(grid)
    };
  });
}
