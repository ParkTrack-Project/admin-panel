const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(path, dependencies = {}, globals = {}) {
  const source = readFileSync(`${__dirname}/../src/${path}.ts`, 'utf8').replaceAll('import.meta.env', '({})');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, AbortController,
    require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name),
    ...globals
  });
  return exports;
}

const items = (first, last) => Array.from({ length: first - last + 1 }, (_, index) => ({
  detection_run_id: first - index
}));

test('sidebar width preferences are bounded and viewport clamping is reversible', () => {
  const { sidebarWidthLimit, constrainSidebarWidth, readSidebarWidth, sidebarKeyboardWidth } = load('layout/sidebarSizing');
  assert.equal(readSidebarWidth(null), 192);
  assert.equal(readSidebarWidth(''), 192);
  assert.equal(readSidebarWidth('invalid'), 192);
  assert.equal(readSidebarWidth('9999'), 384);
  assert.equal(readSidebarWidth('100'), 176);
  const preferred = readSidebarWidth('352');
  assert.equal(constrainSidebarWidth(preferred, sidebarWidthLimit(1024)), 256);
  assert.equal(constrainSidebarWidth(preferred, sidebarWidthLimit(1440)), 352);
  assert.equal(sidebarWidthLimit(761), 192);
  assert.equal(sidebarKeyboardWidth('ArrowRight', 192, 384), 208);
  assert.equal(sidebarKeyboardWidth('ArrowLeft', 192, 384, true), 176);
  assert.equal(sidebarKeyboardWidth('Home', 384, 384), 176);
  assert.equal(sidebarKeyboardWidth('End', 192, 256), 256);
  assert.equal(sidebarKeyboardWidth('Tab', 192, 384), undefined);
});

test('a fitted image remains fitted when the labeling viewport becomes narrow', () => {
  const { fitImageView, resizeImageView } = load('geometry/transforms');
  const image = { naturalWidth: 640, naturalHeight: 360 };
  const desktop = { w: 900, h: 650 };
  const mobile = { w: 320, h: 400 };
  const view = resizeImageView(fitImageView(image, desktop), image, desktop, mobile);
  assert.equal(view.scale, .5);
  assert.equal(view.offsetX, 0);
  assert.equal(view.offsetY, 110);
});

test('resizing a manually zoomed image preserves the center image point', () => {
  const { screenToImage, resizeImageView } = load('geometry/transforms');
  const image = { naturalWidth: 640, naturalHeight: 360 };
  const desktop = { w: 800, h: 600 }, mobile = { w: 320, h: 400 };
  const before = { scale: 2, offsetX: -140, offsetY: 30 };
  const after = resizeImageView(before, image, desktop, mobile);
  assert.equal(after.scale, 2);
  assert.deepEqual(screenToImage(desktop.w / 2, desktop.h / 2, before), screenToImage(mobile.w / 2, mobile.h / 2, after));
});

test('a moving pinch keeps the same image point under its center and clamps zoom', () => {
  const { screenToImage, zoomImageView } = load('geometry/transforms');
  const start = { scale: .5, offsetX: 12, offsetY: 30 };
  const from = { x: 100, y: 120 }, to = { x: 140, y: 90 };
  const zoomed = zoomImageView(start, 2, from, to);
  assert.equal(zoomed.scale, 1);
  assert.deepEqual(screenToImage(from.x, from.y, start), screenToImage(to.x, to.y, zoomed));
  const panned = zoomImageView(zoomed, 1, to, from);
  assert.equal(panned.scale, 1);
  assert.equal(panned.offsetX, zoomed.offsetX - 40);
  assert.equal(panned.offsetY, zoomed.offsetY + 30);
  assert.equal(zoomImageView(start, 100, from).scale, 12);
  assert.equal(zoomImageView(start, .00001, from).scale, .01);
  // An exceptionally small fit scale must not jump in the wrong direction.
  assert.equal(zoomImageView({ ...start, scale: .001 }, .5, from).scale, .001);
});

test('vertex keyboard nudges respect image bounds, geographic axes and modifier steps', () => {
  const { nudgeVertex, frameVertexBounds, MAP_VERTEX_BOUNDS, nextSelection, shortcutKey } = load('geometry/keyboardGeometry');
  const bounds = frameVertexBounds(640, 360);
  const move = (point, key, fast = false) => nudgeVertex(point, key, fast, 'frame', bounds);
  assert.equal(move({ x: 0, y: 2 }, 'ArrowLeft').x, 0);
  assert.equal(move({ x: 635, y: 10 }, 'ArrowRight', true).x, 639);
  assert.equal(move({ x: 5, y: 10 }, 'ArrowUp').y, 9);
  assert.equal(move({ x: 5, y: 355 }, 'ArrowDown', true).y, 359);
  assert.equal(move({ x: 5, y: 10 }, 'Tab'), undefined);
  assert.equal(nudgeVertex({ x: 37.62, y: 55.75 }, 'ArrowUp', false, 'map', MAP_VERTEX_BOUNDS).y, 55.75001);
  assert.equal(nudgeVertex({ x: 37.62, y: 55.75 }, 'ArrowRight', true, 'map', MAP_VERTEX_BOUNDS).x, 37.6201);
  assert.equal(nudgeVertex({ x: 37.62, y: 55.750000123 }, 'ArrowRight', true, 'map', MAP_VERTEX_BOUNDS).y, 55.750000123);
  assert.equal(nudgeVertex({ x: 179.999999, y: 0 }, 'ArrowRight', true, 'map', MAP_VERTEX_BOUNDS).x, 180);
  assert.equal(nextSelection(3, 4, 'PageDown'), 0);
  assert.equal(nextSelection(0, 4, 'PageUp'), 3);
  assert.equal(nextSelection(-1, 4, 'PageDown'), 0);
  assert.equal(nextSelection(1, 4, 'End'), 3);
  assert.equal(shortcutKey({ key: 'т', code: 'KeyN' }), 'n');
});

test('revealing a keyboard vertex pans minimally and preserves manual zoom', () => {
  const { revealImagePoint, imageToScreen } = load('geometry/transforms');
  const view = { scale: 2, offsetX: -300, offsetY: -50 };
  const unchanged = revealImagePoint(view, { x: 200, y: 100 }, { w: 320, h: 240 });
  assert.equal(unchanged.offsetX, view.offsetX);
  assert.equal(unchanged.offsetY, view.offsetY);
  const next = revealImagePoint(view, { x: 10, y: 350 }, { w: 320, h: 240 });
  assert.equal(next.scale, 2);
  const revealed = imageToScreen(10, 350, next);
  assert.equal(revealed.x, 24);
  assert.equal(revealed.y, 216);
});

test('list membership checks deduplicate runs and cursor overlaps with bounded concurrency', async () => {
  const { collections, countDetectionListMemberships } = load('api/detectionCollections', { './http': {} });
  let pending = 0, peak = 0;
  const requests = [];
  collections.lists = async ({ detection_run_id: run, cursor }) => {
    requests.push([run, cursor]);
    peak = Math.max(peak, ++pending);
    await new Promise(setImmediate);
    pending--;
    return cursor
      ? { items: [{ list_id: 1 }, { list_id: run + 10 }] }
      : { items: [{ list_id: 1 }], next_cursor: 'next' };
  };
  const result = await countDetectionListMemberships([1, 2, 3, 4, 5, 6, 1]);
  assert.equal(result[1], 6);
  for (let run = 1; run <= 6; run++) assert.equal(result[run + 10], 1);
  assert.equal(requests.length, 12);
  assert.equal(peak, 4);
});

test('aborting membership checks prevents scheduling additional cursor requests', async () => {
  const { collections, countDetectionListMemberships } = load('api/detectionCollections', { './http': {} });
  const controller = new AbortController();
  let requested = 0;
  collections.lists = async () => {
    requested++;
    controller.abort();
    return { items: [], next_cursor: 'next' };
  };
  await assert.rejects(countDetectionListMemberships([1, 2, 3, 4, 5, 6], controller.signal), { name: 'AbortError' });
  assert.equal(requested, 1);
});

test('refresh stitches a burst of new runs onto a loaded cursor range beyond 100', async () => {
  const { refreshDetectionRuns } = load('api/detectionHistory');
  const requests = [];
  const loaded = { items: items(200, 51), next_cursor: 'tail-opaque' };
  const updated = await refreshDetectionRuns(loaded, async cursor => {
    requests.push(cursor);
    return cursor
      ? { items: items(210, 161), next_cursor: 'fresh-tail' }
      : { items: items(260, 211), next_cursor: 'new-head' };
  }, new AbortController().signal);
  assert.deepEqual(requests, [undefined, 'new-head']);
  assert.deepEqual(Array.from(updated.items, item => item.detection_run_id), items(260, 51).map(item => item.detection_run_id));
  assert.equal(updated.next_cursor, 'tail-opaque');
});

test('refresh exposes a new cursor and deduplicates overlapping canonical IDs', async () => {
  const { refreshDetectionRuns } = load('api/detectionHistory');
  const loaded = { items: items(49, 1) };
  const updated = await refreshDetectionRuns(loaded, async () => ({
    items: [{ detection_run_id: 1000, canonical_detection_run_id: 50 }, ...items(49, 1)],
    next_cursor: 'has-older'
  }), new AbortController().signal);
  assert.equal(updated.items.length, 50);
  assert.equal(updated.items[0].detection_run_id, 50);
  assert.equal(updated.next_cursor, 'has-older');
});

test('an exhausted refresh removes rows that are no longer returned by the API', async () => {
  const { refreshDetectionRuns } = load('api/detectionHistory');
  const updated = await refreshDetectionRuns({ items: items(5, 1) }, async () => ({ items: [] }), new AbortController().signal);
  assert.equal(updated.items.length, 0);
  assert.equal(updated.next_cursor, undefined);
});

test('a changed cursor scope rebuilds the loaded range with new cursors and no stale rows', async () => {
  const { reconcileDetectionRuns } = load('api/detectionHistory');
  const requested = [];
  const result = await reconcileDetectionRuns({ items: items(200, 101), next_cursor: 'old-scope' }, async cursor => {
    requested.push(cursor);
    return cursor ? { items: items(250, 201), next_cursor: 'new-tail' } : { items: items(300, 251), next_cursor: 'new-page' };
  }, new AbortController().signal);
  assert.deepEqual(requested, [undefined, 'new-page']);
  assert.equal(result.items.length, 100);
  assert.equal(result.items[0].detection_run_id, 300);
  assert.equal(result.items.at(-1).detection_run_id, 201);
  assert.equal(result.next_cursor, 'new-tail');
});

test('incorrect registry merges both negative ratings, retains the latest feedback, and consumes only source cursors', async () => {
  const { readIncorrectFeedbackPage, uniqueFeedbackRuns } = load('api/incorrectFeedback');
  const row = (feedback_id, run, rating) => ({ feedback_id, rating, created_at: new Date(feedback_id * 1000).toISOString(),
    detection: { detection_run_id: run, canonical_detection_run_id: run }, comment: `feedback ${feedback_id}` });
  const reads = [];
  const readPage = async (rating, cursor) => {
    reads.push([rating, cursor]);
    if (rating === 'incorrect') return cursor ? { items: [row(3, 30, rating)] } : { items: [row(8, 80, rating)], next_cursor: 'incorrect-next' };
    return cursor ? { items: [row(2, 20, rating)] } : { items: [row(7, 70, rating), row(6, 80, rating)], next_cursor: 'partial-next' };
  };
  const signal = new AbortController().signal;
  const first = await readIncorrectFeedbackPage(readPage, undefined, signal, 2);
  assert.deepEqual(Array.from(first.items, r => r.feedback_id), [8, 7]);
  assert.ok(first.next_cursor);
  const second = await readIncorrectFeedbackPage(readPage, first.next_cursor, signal, 3);
  assert.deepEqual(Array.from(second.items, r => r.feedback_id), [6, 3, 2]);
  assert.equal(second.next_cursor, undefined);
  assert.deepEqual(Array.from(uniqueFeedbackRuns([...first.items, ...second.items]), r => r.feedback_id), [8, 7, 3, 2]);
  assert.deepEqual(reads, [['incorrect', undefined], ['partially_correct', undefined], ['incorrect', 'incorrect-next'], ['partially_correct', 'partial-next']]);
});

test('camera snapshot cache shares requests, keeps storage links and revokes live object URLs on context change', async () => {
  let context = new AbortController();
  const calls = [], revoked = [];
  const { fetchCachedCameraSnapshot } = load('api/cameraSnapshotCache', {
    './cameras': { camerasApi: { getSnapshot: async (id, mode) => {
      calls.push([id, mode]);
      const image_url = mode === 'latest' ? `blob:${id}-${mode}-${calls.length}` : `https://storage.example/${id}/${mode}-${calls.length}.jpg`;
      return { image_url };
    } } }, './http': { contextReadSignal: () => context.signal }
  }, { URL: { revokeObjectURL: url => revoked.push(url) }, DOMException });
  const first = fetchCachedCameraSnapshot(1, 'detection');
  assert.equal(fetchCachedCameraSnapshot(1, 'detection'), first);
  assert.equal((await first).image_url, 'https://storage.example/1/detection-1.jpg');
  assert.equal((await fetchCachedCameraSnapshot(1, 'detection')).image_url, 'https://storage.example/1/detection-1.jpg');
  await fetchCachedCameraSnapshot(1, 'annotated');
  await fetchCachedCameraSnapshot(1, 'latest');
  await fetchCachedCameraSnapshot(2, 'latest');
  context.abort(); context = new AbortController();
  assert.deepEqual(revoked, ['blob:1-latest-3', 'blob:2-latest-4']);
  assert.equal((await fetchCachedCameraSnapshot(1, 'detection')).image_url, 'https://storage.example/1/detection-5.jpg');
  assert.equal(calls.length, 5);
});

test('a late snapshot from the previous context is discarded rather than entering the new cache', async () => {
  let scope = new AbortController(), finish;
  const revoked = [];
  const { fetchCachedCameraSnapshot } = load('api/cameraSnapshotCache', {
    './cameras': { camerasApi: { getSnapshot: () => new Promise(resolve => { finish = resolve; }) } },
    './http': { contextReadSignal: () => scope.signal }
  }, { URL: { revokeObjectURL: url => revoked.push(url) }, DOMException });
  const old = fetchCachedCameraSnapshot(1, 'latest');
  const reject = assert.rejects(old, { name: 'AbortError' });
  scope.abort(); scope = new AbortController();
  finish({ image_url: 'blob:old-context' });
  await reject;
  assert.deepEqual(revoked, ['blob:old-context']);
  const next = fetchCachedCameraSnapshot(1, 'latest');
  finish({ image_url: 'blob:new-context' });
  assert.equal((await next).image_url, 'blob:new-context');
  const stored = fetchCachedCameraSnapshot(1, 'detection');
  const storedReject = assert.rejects(stored, { name: 'AbortError' });
  scope.abort(); scope = new AbortController();
  finish({ image_url: 'https://storage.example/old.jpg' });
  await storedReject;
  assert.deepEqual(revoked, ['blob:old-context', 'blob:new-context']);
  const storedNew = fetchCachedCameraSnapshot(1, 'detection');
  finish({ image_url: 'https://storage.example/new.jpg' });
  assert.equal((await storedNew).image_url, 'https://storage.example/new.jpg');
});

test('unconfirmed hash changes cannot update nested pages and cancellation restores the old route', async () => {
  const browser = new EventTarget();
  browser.location = { hash: '#/users', pathname: '/', search: '' };
  let finish;
  let confirm = true;
  const states = [];
  const routes = load('router/routes', {
    react: { useState: init => [init(), value => states.push(value)], useEffect: fn => fn() },
    './pendingChanges': { confirmPendingChanges: () => confirm === true ? true : new Promise(resolve => { finish = resolve; }), consumeConfirmedHash: () => false }
  }, { window: browser, Event, URLSearchParams, history: { replaceState: (_s, _t, hash) => { browser.location.hash = hash; } } });
  routes.useHashLocation(true); routes.useHashLocation();
  confirm = false;
  browser.location.hash = '#/zones?zoneId=42'; browser.dispatchEvent(new Event('hashchange'));
  assert.equal(routes.routeFromHash(), 'users');
  assert.equal(routes.routeQuery().get('zoneId'), null);
  finish(false); await new Promise(setImmediate);
  assert.equal(browser.location.hash, '#/users');
  browser.location.hash = '#/zones?zoneId=42'; browser.dispatchEvent(new Event('hashchange'));
  finish(true); await new Promise(setImmediate);
  assert.equal(routes.routeFromHash(), 'zones');
  assert.equal(routes.routeQuery().get('zoneId'), '42');
  assert.equal(states.at(-1), '#/zones?zoneId=42');
});

test('published previews use direct URLs, bound preloads and clear them on context change', async () => {
  let context = new AbortController();
  const images = [];
  const cleared = [];
  const artifacts = load('api/detectionArtifacts', {
    './analytics': { analyticsApi: { detection: () => assert.fail('unexpected details') } }
  }, { URL, fetch: () => assert.fail('unexpected binary fetch') });
  const { loadDetectionPreview, preloadDetectionPreview } = load('api/detectionPreviews', {
    './detectionArtifacts': artifacts, './http': { contextReadSignal: () => context.signal }
  }, { AbortSignal, Image: class {
    set src(url) { assert.equal(this.referrerPolicy, 'no-referrer'); this.url = url; images.push(url); }
    removeAttribute(name) { assert.equal(name, 'src'); cleared.push(this.url); }
  } });
  const detail = { detection_run_id: 1, canonical_detection_run_id: 1, camera_id: 8, raw_snapshot_url: 'https://storage.example/1/raw.jpg', annotated_snapshot_url: 'https://storage.example/1/annotated.jpg' };
  preloadDetectionPreview(detail, 'raw');
  preloadDetectionPreview(detail, 'raw');
  preloadDetectionPreview(detail, 'annotated');
  assert.equal(await loadDetectionPreview(detail, 'raw'), detail.raw_snapshot_url);
  assert.equal(await loadDetectionPreview(detail, 'annotated'), detail.annotated_snapshot_url);
  assert.deepEqual(images, [detail.raw_snapshot_url, detail.annotated_snapshot_url]);
  for (let id = 2; id <= 25; id++) {
    preloadDetectionPreview({ detection_run_id: id, raw_snapshot_url: `https://storage.example/${id}/raw.jpg` }, 'raw');
  }
  context.abort();
  assert.equal(cleared.length, 24);
  assert.ok(!cleared.includes(detail.raw_snapshot_url));
  context = new AbortController();
  preloadDetectionPreview(detail, 'raw');
  assert.equal(images.filter(url => url === detail.raw_snapshot_url).length, 2);
});

test('metadata fallback and explicit retry resolve the current storage URL, and context abort cancels pending previews', async () => {
  const context = new AbortController();
  const detail = { detection_run_id: 1, canonical_detection_run_id: 1, camera_id: 8, has_raw_snapshot: true };
  const calls = [];
  let hold = false, finish;
  const artifacts = load('api/detectionArtifacts', {
    './analytics': { analyticsApi: { detection: async (id, signal) => {
      calls.push(id);
      assert.equal(signal.aborted, false);
      if (hold) return new Promise(resolve => { finish = resolve; });
      return { ...detail, raw_snapshot_url: `https://storage.example/${calls.length}/raw.jpg` };
    } } }
  }, { URL });
  const { loadDetectionPreview } = load('api/detectionPreviews', {
    './detectionArtifacts': artifacts, './http': { contextReadSignal: () => context.signal }
  }, { AbortSignal });
  const url = await loadDetectionPreview(detail, 'raw');
  assert.equal(url, 'https://storage.example/1/raw.jpg');
  assert.equal(await loadDetectionPreview({ ...detail, raw_snapshot_url: url }, 'raw'), url);
  assert.deepEqual(calls, [1]);
  assert.equal(await loadDetectionPreview({ ...detail, raw_snapshot_url: url }, 'raw', undefined, true), 'https://storage.example/2/raw.jpg');
  hold = true;
  const pending = loadDetectionPreview(detail, 'raw', new AbortController().signal);
  const rejected = assert.rejects(pending, { name: 'AbortError' });
  context.abort();
  finish({ ...detail, raw_snapshot_url: url });
  await rejected;
});

test('list additions use 1000-ID batches and retry only failed IDs', async () => {
  const attempts = [];
  const { addDetectionListBatches } = load('api/detectionCollections', {
    './http': {
      request: async (method, path, { detection_run_ids: ids }) => {
        assert.equal(method, 'POST');
        assert.equal(path, '/admin/analytics/detection-lists/4/items');
        attempts.push(Array.from(ids));
        if (attempts.length === 2) throw new Error('Temporary API failure');
      }
    }
  });
  const runs = Array.from({ length: 2001 }, (_, index) => index + 1);
  const result = await addDetectionListBatches(4, runs);
  assert.deepEqual(attempts.map(batch => batch.length), [1000, 1000, 1]);
  assert.deepEqual(Array.from(result.failed), runs.slice(1000, 2000));
  assert.match(result.error.message, /Temporary/);
  assert.equal((await addDetectionListBatches(4, result.failed)).failed.length, 0);
  assert.deepEqual(attempts[3], runs.slice(1000, 2000));
});

test('list additions stop between batches when the user context has changed', async () => {
  const controller = new AbortController();
  let requests = 0;
  const { addDetectionListBatches } = load('api/detectionCollections', { './http': { request: async () => { requests++; controller.abort(); } } });
  await assert.rejects(addDetectionListBatches(4, Array.from({ length: 2001 }, (_, index) => index + 1), controller.signal), { name: 'AbortError' });
  assert.equal(requests, 1);
});

test('design tokens provide AA contrast for primary text, control borders, and accent buttons in both themes', () => {
  const css = readFileSync(`${__dirname}/../src/styles/tokens.css`, 'utf8');
  const values = block => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*#([\da-f]{6}|[\da-f]{3});/gi)]
    .map(match => [match[1], match[2].length === 3 ? [...match[2]].map(value => value.repeat(2)).join('') : match[2]]));
  const light = values(css.split(":root[data-theme='dark']")[0]);
  const dark = { ...light, ...values(css.split(":root[data-theme='dark']")[1]) };
  const luminance = hex => [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
  for (const theme of [light, dark]) {
    for (const foreground of ['text', 'muted', 'link']) {
      for (const background of ['panel', 'panel-soft', 'surface-active', 'bg']) {
        assert.ok(contrast(theme[foreground], theme[background]) >= 4.5, `${foreground} on ${background}`);
      }
    }
    for (const tone of ['danger', 'warning', 'ok', 'info', 'violet']) {
      assert.ok(contrast(theme[tone], theme[`${tone}-bg`]) >= 4.5, `${tone} status`);
    }
    assert.ok(contrast(theme.danger, theme.panel) >= 4.5, 'inline validation');
    for (const foreground of ['sidebar-text', 'sidebar-muted']) {
      for (const background of ['sidebar-bg', 'sidebar-active']) assert.ok(contrast(theme[foreground], theme[background]) >= 4.5, foreground);
    }
    assert.ok(contrast(theme.panel, theme.text) >= 4.5, 'inverse chart tooltip');
    assert.ok(contrast(theme['control-border'], theme.panel) >= 3);
    assert.ok(contrast(theme.focus, theme['panel-soft']) >= 3, 'chart focus marker');
    assert.ok(contrast(theme['on-accent'], theme.accent) >= 4.5);
  }
});

test('refreshing an empty camera keeps draft IDs independent for editing', async () => {
  const geometry = load('geometry/zoneGeometry');
  const { useStore } = load('store/useStore', {
    '@/api/client': { api: {} },
    '@/api/zones': { listAllZones: async () => [] },
    '@/geometry/zoneEdits': load('geometry/zoneEdits', { './zoneGeometry': geometry }),
    '@/geometry/zoneGeometry': geometry,
    '@/geometry/keyboardGeometry': load('geometry/keyboardGeometry'),
    '@/auth/sessionStore': { useSessionStore: { getState: () => ({ currentPartnerId: 1 }) } }
  });
  useStore.getState().setCamera('42');
  const draw = () => {
    useStore.getState().addZone();
    for (const [x, y] of [[1, 1], [4, 1], [4, 4], [1, 4]]) useStore.getState().zoneDraftAddPoint({ x, y });
    useStore.getState().createZoneFromDraft();
  };
  draw();
  assert.equal(await useStore.getState().loadZones(), true);
  draw();
  const [first, second] = useStore.getState().zones;
  assert.notEqual(first.id, second.id);
  useStore.getState().updateZone(first.id, { capacity: 4 });
  useStore.getState().updateZone(second.id, { pay: 7 });
  assert.deepEqual(Array.from(useStore.getState().zones, zone => [zone.capacity, zone.pay]), [[4, 0], [1, 7]]);
});

test('geometry history restores draft selection, rejects no-op/out-of-bounds steps and preserves map vertex slots', async () => {
  const geometry = load('geometry/zoneGeometry');
  const edits = load('geometry/zoneEdits', { './zoneGeometry': geometry });
  let creates = 0;
  const { useStore } = load('store/useStore', {
    '@/api/client': { api: {} },
    '@/api/zones': { listAllZones: async () => [], zonesApi: { create: async () => { creates++; return { zone_id: 9 }; } } },
    '@/geometry/zoneEdits': edits,
    '@/geometry/zoneGeometry': geometry,
    '@/geometry/keyboardGeometry': load('geometry/keyboardGeometry'),
    '@/auth/sessionStore': { useSessionStore: { getState: () => ({ currentPartnerId: 1 }) } }
  });
  const state = () => useStore.getState();
  state().setCamera('42');
  state().setViewMode('labeler');
  state().setImage({ url: 'fixture', naturalWidth: 640, naturalHeight: 360 });
  state().addZone();
  assert.equal(state().setFrameVertex(0, { x: 10, y: 10 }), true);
  assert.equal(state().activeVertexIndex, 1);
  assert.equal(state().setFrameVertex(1, { x: 100, y: 10 }), true);
  assert.equal(state().setFrameVertex(0, { x: 12, y: 10 }), true);
  const before = state().geometryUndo.length;
  assert.equal(state().setFrameVertex(0, { x: 12, y: 10 }), false);
  assert.equal(state().setFrameVertex(0, { x: 640, y: 10 }), false);
  assert.equal(state().setFrameVertex(3, { x: 10, y: 100 }), false);
  assert.equal(state().geometryUndo.length, before);
  state().setFrameVertex(2, { x: 100, y: 100 });
  state().setFrameVertex(3, { x: 100, y: 10 }); // duplicate corner
  assert.equal(state().tool, 'drawZone');
  assert.equal(state().zones.length, 0);
  state().setFrameVertex(3, { x: 12, y: 100 });
  const draftId = state().activeZoneId;
  assert.equal(state().tool, 'editZone');
  assert.ok(draftId < 0);
  state().setViewMode('zoneMapSelector');
  state().undoGeometry();
  assert.equal(state().viewMode, 'labeler');
  assert.equal(state().tool, 'drawZone');
  assert.equal(state().zoneDraft.length, 4);
  state().redoGeometry();
  assert.equal(state().viewMode, 'zoneMapSelector');
  assert.equal(state().activeZoneId, draftId);
  assert.equal(await state().saveZone(draftId), false);
  assert.equal(creates, 0);
  assert.equal(state().setMapVertex(draftId, 2, { x: 37.621, y: 55.751 }), true);
  let slots = edits.mapVertexSlots(state().zones[0]);
  assert.equal(slots[0], undefined);
  assert.equal(slots[2].x, 37.621);
  state().setMapVertex(draftId, 0, { x: 37.62, y: 55.75 });
  state().setMapVertex(draftId, 1, { x: 37.621, y: 55.75 });
  state().setMapVertex(draftId, 3, { x: 37.62, y: 55.751 });
  state().undoGeometry();
  slots = edits.mapVertexSlots(state().zones[0]);
  assert.equal(slots[3], undefined);
  assert.equal(slots[2].x, 37.621);
  state().redoGeometry();
  assert.equal(await state().saveZone(draftId), true);
  assert.equal(creates, 1);
  assert.equal(state().activeZoneId, 9);
  assert.equal(state().geometryUndo.length, 0);
});

test('renders stored polygon rings with five vertices and rejects collapsed geometry', () => {
  const { zoneGeometry } = load('geometry/zoneGeometry');
  const ring = [[20, 10], [21, 10], [22, 11], [21, 12], [20, 11], [20, 10]];
  const zone = { image_quad: [], points: [], geometry: { type: 'Polygon', coordinates: [ring] } };
  assert.deepEqual(Array.from(zoneGeometry(zone).map[0], ({ x, y }) => [x, y]), ring);
  zone.geometry.coordinates = [[[20, 10], [21, 10], [22, 10], [20, 10]]];
  assert.equal(zoneGeometry(zone).map, undefined);
});

test('membership grants stay within the target organization and Quality requires an explicit global grant', () => {
  const { hasPartnerMemberGrant, canViewDetectionQuality } = load('auth/sessionStore', {
    '@/api/http': {}, '@/preferences/localPreferences': {}, '@/store/useStore': {}
  });
  const member = {
    global_role: 'user', permissions: ['partner_members.invite', 'analytics.feedback.view'],
    partner_memberships: [
      { partner_id: 1, permissions: ['partner_members.invite'] },
      { partner_id: 2, permissions: ['partner_members.view'] },
      { partner_id: 3, permissions: ['partner_members.invite'], is_active: false }
    ]
  };
  assert.equal(hasPartnerMemberGrant(member, 1, 'partner_members.invite'), true);
  assert.equal(hasPartnerMemberGrant(member, 2, 'partner_members.invite'), false);
  assert.equal(hasPartnerMemberGrant(member, 3, 'partner_members.invite'), false);
  assert.equal(canViewDetectionQuality(member), false);
  assert.equal(canViewDetectionQuality({ ...member, global_role: 'admin', permissions: [] }), false);
  assert.equal(canViewDetectionQuality({ ...member, global_role: 'admin' }), true);
});

test('parking-only membership does not expose cameras or detection review from a different organization', () => {
  const { useSessionStore } = load('auth/sessionStore', {
    '@/api/http': {}, '@/preferences/localPreferences': {}, '@/store/useStore': {}
  });
  const user = {
    global_role: 'user', permissions: ['zones.view', 'cameras.view', 'analytics.view', 'analytics.feedback.create'],
    partner_memberships: [
      { partner_id: 1, role: 'partner_analyst', permissions: ['zones.view', 'cameras.view', 'analytics.view', 'analytics.feedback.create'] },
      { partner_id: 2, role: 'partner_parking_viewer', permissions: ['zones.view'] }
    ]
  };
  useSessionStore.setState({ user, currentPartnerId: 2 });
  assert.equal(useSessionStore.getState().hasPermission('zones.view'), true);
  for (const permission of ['cameras.view', 'analytics.view', 'analytics.feedback.create']) {
    assert.equal(useSessionStore.getState().hasPermission(permission), false);
  }
  useSessionStore.setState({ currentPartnerId: 1 });
  assert.equal(useSessionStore.getState().hasPermission('cameras.view'), true);
  assert.equal(useSessionStore.getState().hasPermission('analytics.view'), true);
});

test('feedback read and delete operations use feedback IDs and preserve false read filters', async () => {
  const calls = [];
  const { buildQuery } = load('api/http', { './requestLog': {} }, { URLSearchParams });
  const { collections } = load('api/detectionCollections', { './http': {
    request: async (method, path, body) => calls.push({ method, path, body: body && JSON.parse(JSON.stringify(body)) }),
    buildQuery
  } });
  await collections.feedback({ is_read: false });
  await collections.setFeedbackRead([7, 8], false);
  await collections.deleteFeedback([8]);
  assert.equal(calls[0].path, '/admin/analytics/feedback?limit=50&is_read=false');
  assert.deepEqual(calls[1], { method: 'PATCH', path: '/admin/analytics/feedback/read-status', body: { feedback_ids: [7, 8], is_read: false } });
  assert.deepEqual(calls[2], { method: 'DELETE', path: '/admin/analytics/feedback', body: { feedback_ids: [8] } });
});
