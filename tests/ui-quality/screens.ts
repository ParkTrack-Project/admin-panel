import type { Page } from '@playwright/test';
import { expect, button, openFixture, openLabeler, openReview, type FixtureRoute } from './fixtures';

const route = (name: FixtureRoute) => (page: Page) => openFixture(page, name);
const anonymous = (hash: string, title: string) => async (page: Page) => {
  await page.goto(`/#/${hash}`);
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
};

async function cameraDetails(page: Page) {
  await openFixture(page, 'cameras');
  await button(page, 'Камера 2').click();
  const panel = page.getByRole('region', { name: 'Карточка камеры Камера 2' });
  await panel.getByRole('button', { name: 'Live — свежий кадр' }).click();
  await expect(panel.getByRole('img', { name: 'Кадр камеры Камера 2' })).toBeVisible();
  return panel;
}

async function selectIncorrect(page: Page) {
  await openFixture(page, 'quality');
  await button(page, 'Ошибочные распознавания').click();
  const registry = page.locator('.admin-registry');
  for (const id of ['#1000', '#999']) {
    await registry.getByRole('row').filter({ has: button(page, id) }).getByRole('checkbox').check();
  }
}

export async function analyticsTab(page: Page, name: string) {
  await openFixture(page, 'analytics');
  const menu = button(page, 'Открыть меню');
  if (await menu.isVisible()) {
    await menu.click();
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page.locator('.shell-mobile-title')).toHaveText(name);
    return;
  }
  const tab = page.getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

// Cover anonymous routes, every primary authenticated section and the states
// containing the main editing/review interactions. Map tiles are not in scope.
export const screens: Record<string, (page: Page) => Promise<unknown>> = {
  login: anonymous('login', 'Вход'),
  register: anonymous('register', 'Регистрация'),
  'password-reset': anonymous('password-reset', 'Сброс пароля'),
  'password-reset-token': async page => {
    await anonymous('password-reset?reset_token=local-fixture', 'Сброс пароля')(page);
    await expect(page.getByLabel('Новый пароль', { exact: true })).toBeVisible();
  },
  dashboard: route('dashboard'),
  cameras: route('cameras'),
  'camera-detail': cameraDetails,
  'calibration-dialog': async page => {
    const panel = await cameraDetails(page);
    await panel.getByRole('button', { name: 'Редактировать камеру' }).click();
    await panel.getByText('Расширенные настройки', { exact: true }).click();
    await panel.getByRole('button', { name: 'Развернуть редактор JSON' }).click();
    await expect(page.getByRole('dialog', { name: 'Редактор калибровки' })).toBeVisible();
  },
  labeler: async page => {
    await openLabeler(page);
    const sidebar = page.getByRole('complementary', { name: 'Зоны и свойства' });
    await sidebar.getByRole('button', { name: /Зона #1/ }).click();
    await expect(sidebar.getByRole('spinbutton', { name: 'Вместимость' })).toHaveValue('10');
  },
  zones: route('zones'),
  analytics: route('analytics'),
  'analytics-infrastructure': async page => {
    await analyticsTab(page, 'Инфраструктура');
    await expect(page.getByRole('heading', { name: 'Карта зон и камер' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Камеры аналитики' }).getByRole('listitem')).toHaveCount(57);
  },
  'analytics-detections': async page => {
    await analyticsTab(page, 'Распознавания');
    await expect(page.getByRole('button', { name: 'Выбор камеры' })).toBeVisible();
    await expect(page.locator('.recognition-row .item').first()).toBeVisible();
  },
  'analytics-forecast': async page => {
    await analyticsTab(page, 'Прогнозирование');
    await expect(page.getByText('Выберите парковочную зону, чтобы увидеть прогноз занятости.', { exact: true })).toBeVisible();
    await expect(page.locator('.analytics-result-title').first()).toBeVisible();
  },
  quality: route('quality'),
  'incorrect-detections': async page => {
    await openFixture(page, 'quality');
    await button(page, 'Ошибочные распознавания').click();
    await expect(button(page, '#1000')).toBeVisible();
    await expect(button(page, '#999')).toBeVisible();
  },
  'detection-review': openReview,
  'detection-compare': async page => {
    await selectIncorrect(page);
    await button(page, 'Сравнить детекции').click();
    const compare = page.getByRole('region', { name: 'Сравнение распознаваний' });
    await expect(compare).toBeVisible();
    await expect(compare.locator('img')).toHaveCount(2);
  },
  'detection-lists': route('detection-lists'),
  'list-detail': route('lists'),
  'list-picker-dialog': async page => {
    await selectIncorrect(page);
    await page.getByRole('button', { name: /^В мои списки/ }).click();
    const picker = page.getByRole('dialog', { name: 'Добавить в мои списки' });
    await expect(picker.getByRole('checkbox', { name: /Проверка \(уже в списке: 2\/2\)/ })).toBeVisible();
  },
  users: route('users'),
  partners: route('partners'),
  sources: route('sources'),
  profile: route('profile'),
  'parking-zones': page => openFixture(page, 'zones', 'parking'),
  'access-denied': async page => {
    await openFixture(page, 'zones', 'parking');
    await page.goto('/#/quality');
    await expect(page.getByRole('heading', { name: 'Доступ ограничен' })).toBeVisible();
  },
  'confirm-dialog': async page => {
    await openFixture(page, 'profile');
    const menu = button(page, 'Открыть меню');
    if (await menu.isVisible()) await menu.click();
    await button(page, 'Выйти из аккаунта').click();
    await expect(page.getByRole('dialog', { name: 'Выйти из аккаунта?' })).toBeVisible();
  }
};
