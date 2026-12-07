import { test, expect } from '@playwright/test';
import { bundleRegressions, screenRegressions, type ScreenMeasurement } from './baseline-metrics';

const assets = { js: { files: 3, bytes: 300_000, gzipBytes: 100_000 }, css: { files: 1, bytes: 30_000, gzipBytes: 10_000 } };
const reference: ScreenMeasurement = {
  cold: { assets, apiRequests: 10, apiByRoute: { 'GET /api/v1/cameras': 10 } },
  viewports: { '1440x900': { documentPx: 0, mainPx: 0, labelerPx: 0 } },
  accessibility: { '1440x900': { axeVersion: '4', violations: [{ id: 'label', impact: 'serious', targets: ['["#old"]'] }], incomplete: [] } }
};

test('baseline accepts improvements but rejects a new axe target even at the same count', () => {
  const current = structuredClone(reference);
  current.accessibility['1440x900'].violations = [];
  expect(screenRegressions(current, reference)).toEqual([]);
  current.accessibility['1440x900'].violations = [{ id: 'label', impact: 'serious', targets: ['["#new"]'] }];
  expect(screenRegressions(current, reference)).toContain('1440x900 axe label: ["#new"]');
  current.accessibility['1440x900'].violations = [{ id: 'label', impact: 'critical', targets: ['["#old"]'] }];
  expect(screenRegressions(current, reference)).toContain('1440x900 axe label: impact serious → critical');
});

test('baseline enforces documented overflow, request, and byte budgets', () => {
  const current = structuredClone(reference);
  current.viewports['1440x900'].mainPx = 1;
  current.cold.apiRequests = 11;
  current.cold.assets.js.gzipBytes = 105_000;
  expect(screenRegressions(current, reference)).toEqual([]);
  current.viewports['1440x900'].mainPx = 2;
  current.cold.apiRequests = 12;
  current.cold.assets.js.gzipBytes = 105_001;
  expect(screenRegressions(current, reference)).toEqual([
    'Cold screen JS gzip: 100000 → 105001 bytes (limit 105000)',
    'API requests: 10 → 12 (limit 11)',
    '1440x900 mainPx: 0 → 2 px'
  ]);
  const bundle = { initial: assets, total: assets };
  const updated = structuredClone(bundle);
  updated.total.css.gzipBytes = 12_049;
  expect(bundleRegressions(updated, bundle)).toContain('All production assets CSS gzip: 10000 → 12049 bytes (limit 12048)');
});

test('baseline rejects a measurement that silently drops viewport or accessibility coverage', () => {
  const current = structuredClone(reference);
  delete current.viewports['1440x900'];
  delete current.accessibility['1440x900'];
  expect(screenRegressions(current, reference)).toEqual(['Missing viewport: 1440x900', 'Missing axe scan: 1440x900']);
});
