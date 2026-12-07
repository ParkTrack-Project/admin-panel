import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import type { Page, Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { measureOverflow } from './fixtures';

export const SCHEMA_VERSION = 1;
export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const smokeDist = new URL('../../node_modules/.cache/labeler-smoke/dist/', import.meta.url);

type AssetSize = { files: number; bytes: number; gzipBytes: number };
type AssetMetrics = { js: AssetSize; css: AssetSize };
type ManifestChunk = { file: string; imports?: string[]; css?: string[] };

async function assetMetrics(files: Iterable<string>): Promise<AssetMetrics> {
  const totals: AssetMetrics = {
    js: { files: 0, bytes: 0, gzipBytes: 0 },
    css: { files: 0, bytes: 0, gzipBytes: 0 }
  };
  for (const file of new Set(files)) {
    const kind = file.endsWith('.js') ? 'js' : file.endsWith('.css') ? 'css' : undefined;
    if (!kind) continue;
    const bytes = await readFile(new URL(file, smokeDist));
    totals[kind].files++;
    totals[kind].bytes += bytes.length;
    totals[kind].gzipBytes += gzipSync(bytes).length;
  }
  return totals;
}

export async function measureBundle() {
  const manifest: Record<string, ManifestChunk> = JSON.parse(await readFile(new URL('.vite/manifest.json', smokeDist), 'utf8'));
  const initialFiles = new Set<string>();
  const visited = new Set<string>();
  function visit(key: string) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Missing Vite manifest entry: ${key}`);
    initialFiles.add(chunk.file);
    for (const css of chunk.css ?? []) initialFiles.add(css);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  visit('index.html');
  const allFiles = new Set(Object.values(manifest).flatMap(chunk => [chunk.file, ...(chunk.css ?? [])]));
  return { initial: await assetMetrics(initialFiles), total: await assetMetrics(allFiles) };
}

// Count actual requests during a cold navigation, including lazy chunks and API
// calls made while opening a detail panel. The fixture disables browser caching.
export function trackColdStart(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const assets = new Set<string>();
  const api = new Map<string, number>();
  const startedAt = performance.now();
  const onRequest = (request: Request) => {
    const url = new URL(request.url());
    if (url.origin !== origin) return;
    if (url.pathname.startsWith('/assets/')) assets.add(decodeURIComponent(url.pathname.slice(1)));
    if (url.pathname.startsWith('/api/v1/')) {
      const key = `${request.method()} ${url.pathname}`;
      api.set(key, (api.get(key) ?? 0) + 1);
    }
  };
  page.on('request', onRequest);

  return {
    async finish() {
      const readyMs = Math.round(performance.now() - startedAt);
      // Readiness is asserted by each screen opener, not by network idle. Wait
      // here only to include the fixture's remaining resource/API requests.
      await page.waitForLoadState('networkidle');
      page.off('request', onRequest);
      const timing = await page.evaluate(() => {
        const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        const paint = performance.getEntriesByName('first-contentful-paint')[0];
        return {
          domContentLoadedMs: navigation ? Math.round(navigation.domContentLoadedEventEnd) : null,
          firstContentfulPaintMs: paint ? Math.round(paint.startTime) : null
        };
      });
      return {
        assets: await assetMetrics(assets),
        apiRequests: [...api.values()].reduce((total, count) => total + count, 0),
        apiByRoute: Object.fromEntries([...api.entries()].sort(([a], [b]) => a.localeCompare(b, 'en'))),
        timing: { readyMs, ...timing }
      };
    }
  };
}

export async function scanAccessibility(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const measurement = {
    axeVersion: result.testEngine.version,
    violations: result.violations.map(rule => ({
      id: rule.id,
      impact: rule.impact ?? null,
      targets: rule.nodes.map(node => JSON.stringify(node.target)).sort()
    })).sort((a, b) => a.id.localeCompare(b.id, 'en')),
    // Incomplete checks require human review; they are not considered passes.
    incomplete: result.incomplete.map(rule => ({ id: rule.id, nodes: rule.nodes.length }))
      .sort((a, b) => a.id.localeCompare(b.id, 'en'))
  };
  return { measurement, findings: { testEngine: result.testEngine, violations: result.violations, incomplete: result.incomplete } };
}

export type BundleMeasurement = Awaited<ReturnType<typeof measureBundle>>;
export type ColdMeasurement = Awaited<ReturnType<ReturnType<typeof trackColdStart>['finish']>>;
export type AccessibilityMeasurement = Awaited<ReturnType<typeof scanAccessibility>>['measurement'];
export type ScreenMeasurement = {
  cold: Omit<ColdMeasurement, 'timing'>;
  viewports: Record<string, Awaited<ReturnType<typeof measureOverflow>>>;
  accessibility: Record<string, AccessibilityMeasurement>;
};
export type Baseline = {
  schemaVersion: number;
  fixtureTime: string;
  wcagTags: string[];
  bundle: BundleMeasurement;
  screens: Record<string, ScreenMeasurement>;
};

// Allow small build/toolchain variations but flag material increases. Timing is
// retained in the test report only; wall-clock measurements are not CI gates.
function checkAssets(current: AssetMetrics, previous: AssetMetrics, label: string, differences: string[]) {
  for (const kind of ['js', 'css'] as const) {
    const before = previous[kind].gzipBytes;
    const after = current[kind].gzipBytes;
    const limit = before + Math.max(2048, Math.ceil(before * .05));
    if (after > limit) differences.push(`${label} ${kind.toUpperCase()} gzip: ${before} → ${after} bytes (limit ${limit})`);
  }
}

export function bundleRegressions(current: BundleMeasurement, previous: BundleMeasurement) {
  const differences: string[] = [];
  checkAssets(current.initial, previous.initial, 'Initial static graph', differences);
  checkAssets(current.total, previous.total, 'All production assets', differences);
  return differences;
}

const severity = ['minor', 'moderate', 'serious', 'critical'];

export function screenRegressions(current: ScreenMeasurement, previous: ScreenMeasurement) {
  const differences: string[] = [];
  checkAssets(current.cold.assets, previous.cold.assets, 'Cold screen', differences);
  const requestLimit = previous.cold.apiRequests + Math.max(1, Math.ceil(previous.cold.apiRequests * .1));
  if (current.cold.apiRequests > requestLimit) {
    differences.push(`API requests: ${previous.cold.apiRequests} → ${current.cold.apiRequests} (limit ${requestLimit})`);
  }
  for (const [viewport, overflow] of Object.entries(current.viewports)) {
    const before = previous.viewports[viewport];
    if (!before) { differences.push(`Unrecorded viewport: ${viewport}`); continue; }
    for (const kind of ['documentPx', 'mainPx', 'labelerPx'] as const) {
      if (overflow[kind] > before[kind] + 1) differences.push(`${viewport} ${kind}: ${before[kind]} → ${overflow[kind]} px`);
    }
  }
  for (const [viewport, scan] of Object.entries(current.accessibility)) {
    const before = previous.accessibility[viewport];
    if (!before) { differences.push(`Unrecorded axe scan: ${viewport}`); continue; }
    if (scan.axeVersion !== before.axeVersion) differences.push(`${viewport}: axe version changed; review and record the baseline`);
    for (const rule of scan.violations) {
      const old = before.violations.find(item => item.id === rule.id);
      const targets = new Set(old?.targets ?? []);
      for (const target of rule.targets) {
        if (!targets.has(target)) differences.push(`${viewport} axe ${rule.id}: ${target}`);
      }
      if (old && severity.indexOf(rule.impact ?? '') > severity.indexOf(old.impact ?? '')) {
        differences.push(`${viewport} axe ${rule.id}: impact ${old.impact} → ${rule.impact}`);
      }
    }
  }
  // A reduced scan matrix is a coverage regression, even if its remaining
  // measurements pass. A deliberate matrix change needs a reviewed re-record.
  for (const key of Object.keys(previous.viewports)) if (!current.viewports[key]) differences.push(`Missing viewport: ${key}`);
  for (const key of Object.keys(previous.accessibility)) if (!current.accessibility[key]) differences.push(`Missing axe scan: ${key}`);
  return differences;
}
