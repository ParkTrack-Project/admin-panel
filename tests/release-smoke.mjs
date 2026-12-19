import { build, createServer, preview } from 'vite';
import { fileURLToPath } from 'node:url';
import { preparePresentationFixture, presentationSnapshot, presentationAnalytics, presentationArchive, filterPresentationDetections } from './presentation-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.LABELER_SMOKE_PORT ?? 5192);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid LABELER_SMOKE_PORT');
const production = process.argv.includes('--preview');
const presentation = process.argv.includes('--demo');
const outDir = fileURLToPath(new URL(presentation ? '../node_modules/.cache/labeler-presentation/dist/' : '../node_modules/.cache/labeler-smoke/dist/', import.meta.url));
process.env.VITE_API_BASE_URL = '/api/v1';
process.env.VITE_YANDEX_MAPS_API_KEY = '';
process.env.VITE_YMAPS_API_KEY = '';
process.env.VITE_ANALYTICS_STALE_MINUTES = '10';
const token = 'local-smoke-only';
const parkingToken = 'local-smoke-parking-only';
const viewerToken = 'local-smoke-geometry-viewer';

function storageLinks(id) {
  const base = `http://127.0.0.1:${port}/__smoke/storage/${id}`;
  return { raw_snapshot_url: `${base}/raw.${presentation ? 'png' : 'svg'}`, annotated_snapshot_url: `${base}/annotated.svg`, yolo_labels_url: `${base}/labels.txt` };
}

function createFixture() {
  const now = process.env.LABELER_SMOKE_TIME ? Date.parse(process.env.LABELER_SMOKE_TIME) : Date.now();
  const date = minutes => new Date(now - minutes * 60_000).toISOString();
  const user = { user_id: 1, full_name: 'Тестовый администратор', email: 'smoke@example.test', global_role: 'admin',
    is_active: true, permissions: ['analytics.view', 'analytics.feedback.view', 'analytics.feedback.create', 'cameras.view', 'zones.view'], partner_memberships: [] };
  const parkingUser = { user_id: 3, full_name: 'Тестовый сотрудник парковок', email: 'parking@example.test', global_role: 'user',
    is_active: true, is_email_verified: true, permissions: ['zones.view'], partner_memberships: [{ partner_id: 1, user_id: 3,
      role: 'partner_parking_viewer', permissions: ['zones.view'], read_scope: 'partner_all', write_scope: 'none', delete_scope: 'none', is_active: true }] };
  const viewerUser = { user_id: 4, full_name: 'Тестовый наблюдатель', email: 'viewer@example.test', global_role: 'user',
    is_active: true, permissions: ['zones.view', 'cameras.view', 'admin.monitoring.view'], partner_memberships: [] };
  const users = [user, { user_id: 2, full_name: 'Тестовый оператор', email: 'operator@example.test', phone: '+7 900 000-00-00',
    global_role: 'user', is_active: true, is_email_verified: true }, parkingUser];
  const partners = [{ partner_id: 1, legal_name: 'Тестовая организация', slug: 'fixture', contact_email: 'org@example.test',
    contact_phone: null, is_active: true, created_at: date(1440) }];
  const members = [{ partner_membership_id: 1, user_id: 2, email: users[1].email, full_name: users[1].full_name,
    user_role: 'partner_viewer', read_scope: 'partner_all', write_scope: 'none', delete_scope: 'none', created_at: date(1440) },
    { partner_membership_id: 2, user_id: 3, email: parkingUser.email, full_name: parkingUser.full_name,
      user_role: 'partner_parking_viewer', read_scope: 'partner_all', write_scope: 'none', delete_scope: 'none', created_at: date(1440) }];
  const cameras = Array.from({ length: 57 }, (_, i) => ({ camera_id: i + 1, title: `Камера ${i + 1}`, source: 'Синтетический кадр',
    image_width: 640, image_height: 360, latitude: 55.75, longitude: 37.62, calib: null, partner_id: 1,
    is_active: i % 7 !== 0, created_at: date(1440), updated_at: date(1) }));
  const zones = Array.from({ length: 2 }, (_, i) => ({ zone_id: i + 1, camera_id: 1, partner_id: 1, zone_type: 'standard',
    capacity: 10, pay: 0, occupied: 3, free_count: 7, confidence: .92, is_active: true, location_type: 'open_lot',
    image_polygon: [[60 + 280 * i, 120], [280 + 280 * i, 120], [280 + 280 * i, 320], [60 + 280 * i, 320]],
    geometry: { type: 'Polygon', coordinates: [[[37.62 + i * .001, 55.75], [37.6205 + i * .001, 55.75],
      [37.6205 + i * .001, 55.7505], [37.62 + i * .001, 55.7505], [37.62 + i * .001, 55.75]]] },
    occupancy_updated_at: date(1), created_at: date(1440), updated_at: date(1) }));
  const rows = Array.from({ length: 125 }, (_, i) => ({ detection_run_id: 1000 - i, canonical_detection_run_id: 1000 - i,
    camera_id: 1, zone_id: 1, zone_ids: [1], observed_at: date(i + 1), started_at: date(i + 1), finished_at: date(i + 1),
    status: 'success', model_version: 'fixture-v1', detected_cars_count: i % 7, capacity: 10, occupied_count: i % 7,
    free_count: 10 - i % 7, confidence_avg: .92, processing_time_ms: 250, has_raw_snapshot: true, has_annotated_snapshot: true,
    has_labels: true, has_feedback: i < 3, my_rating: null, ...storageLinks(1000 - i) }));
  const legacyRun = { ...rows[0], detection_run_id: 2000, canonical_detection_run_id: undefined,
    ...storageLinks(2000), yolo_labels_url: null, has_feedback: false, has_labels: false };
  const run = id => Number(id) === legacyRun.detection_run_id ? legacyRun : rows.find(row => row.detection_run_id === Number(id));
  const feedback = [
    { feedback_id: 4, detection_run_id: 1000, rating: 'incorrect', comment: 'Пропущен автомобиль', error_type: 'false_negative_car', created_at: date(.2) },
    { feedback_id: 3, detection_run_id: 999, rating: 'partially_correct', comment: 'Частичная оценка', error_type: 'wrong_zone_assignment', created_at: date(.4) },
    { feedback_id: 2, detection_run_id: 1000, rating: 'partially_correct', comment: 'Другой отзыв', error_type: 'other', created_at: date(.6) },
    { feedback_id: 1, detection_run_id: 998, rating: 'correct', comment: null, created_at: date(.8) },
  ].map(row => ({ ...row, is_read: row.feedback_id % 2 === 0, created_by_user_id: 2, created_by_email: 'operator@example.test', created_by_name: 'Тестовый оператор', detection: run(row.detection_run_id) }));
  const lists = [{ list_id: 1, name: 'Проверка', description: 'Тестовый список', items: [1000, 999, 998] }];
  const jobs = [];
  const sources = [{ source_id: 1, partner_id: 1, entity_type: 'camera', entity_id: 1, source_type: 'detector',
    title: 'Тестовый источник', status: 'active', is_active: true, last_data_at: date(1), created_at: date(1440), updated_at: date(1) }];
  const fixture = { user, parkingUser, viewerUser, users, partners, members, cameras, zones, rows, run, feedback, nextFeedbackId: 5, lists, jobs, sources, date };
  return presentation ? preparePresentationFixture(fixture) : fixture;
}
let state = createFixture();
function json(res, body, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); }
function page(res, items, params) {
  const cursor = Number(params.get('cursor') || 0), limit = Number(params.get('limit') || 50);
  const next = cursor + limit < items.length ? String(cursor + limit) : null;
  json(res, { items: items.slice(cursor, cursor + limit), next_cursor: next, has_more: next != null });
}
function offsetPage(res, items, params) {
  const offset = Number(params.get('offset') || 0), top = Number(params.get('top') || 100);
  json(res, { items: items.slice(offset, offset + top), total: items.length, offset, top });
}
const publicList = ({ items, ...rest }) => ({ ...rest, items_count: items.length });
async function body(req) { let text = ''; for await (const chunk of req) text += chunk; return JSON.parse(text || '{}'); }
function snapshot(res, id, annotated, size, cameraId) {
  if (presentation) {
    const { bytes, contentType } = presentationSnapshot(state, id, annotated, cameraId);
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store', 'X-Snapshot-Captured-At': cameraId ? state.cameras.find(camera => camera.camera_id === cameraId)?.updated_at ?? state.date(1) : state.run(id)?.observed_at ?? state.date(1) });
    return res.end(bytes);
  }
  const [width, height] = size ?? (id % 2 === 0 ? [400, 700] : [800, 350]);
  const cars = Array.from({ length: 3 }, (_, i) => `<rect x="${60 + i * 90}" y="${height / 2}" width="65" height="110" rx="10" fill="${['#b36042', '#426e9d', '#e2d7a1'][i]}" ${annotated ? 'stroke="#dcfa58" stroke-width="6"' : ''}/>`).join('');
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
  res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#384649"/><path d="M0 ${height / 3}H${width}" stroke="#fff" stroke-width="4"/>${cars}<text x="20" y="35" fill="white" font-size="24">#${id} ${annotated ? 'annotated' : 'raw'}</text><rect x="4" y="4" width="${width - 8}" height="${height - 8}" fill="none" stroke="#fff" stroke-width="5"/></svg>`);
}
const destinations = new Map([
  ['dashboard', '#/'], ['cameras', '#/cameras'], ['zones', '#/zones'], ['analytics', '#/analytics'],
  ['quality', '#/quality'], ['lists', '#/detection-lists?listId=1'], ['detection-lists', '#/detection-lists'],
  ['users', '#/users'], ['partners', '#/partners'], ['sources', '#/sources'], ['profile', '#/profile']
]);
function installMock(server) {
  server.middlewares.use(async (req, res, next) => {
    const url = new URL(req.url, `http://localhost:${port}`), params = url.searchParams;
    if (url.pathname === '/__smoke/health') return json(res, { fixture: true, production });
    if (url.pathname === '/__smoke/legacy-snapshot') return snapshot(res, 2000, params.get('variant') === 'annotated');
    const storage = /^\/__smoke\/storage\/(\d+)\/(raw\.(?:png|svg)|annotated\.svg|labels\.txt)$/.exec(url.pathname);
    if (storage) {
      if (req.headers.authorization) return res.writeHead(400, { 'X-Smoke-Unmocked': 'storage-authorization' }).end('Storage must not receive API authorization');
      const [, id, file] = storage;
      const run = state.run(id);
      if (!run) return json(res, { detail: 'File not found' }, 404);
      if (file === 'labels.txt') return res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('0 0.5 0.5 0.2 0.2\n');
      return snapshot(res, Number(id), file === 'annotated.svg');
    }
    if (url.pathname === '/__smoke/reset' && req.method === 'POST') {
      state = createFixture();
      return res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
    }
    if (presentation && url.pathname === '/__demo' && params.get('reset') === '1') state = createFixture();
    const fixture = state;
    const { user, parkingUser, viewerUser, users, partners, members, cameras, zones, rows, run, lists, jobs, sources, date } = fixture;
    if (url.pathname === '/__smoke' || (presentation && url.pathname === '/__demo')) {
      const dest = destinations.get(params.get('page')) ?? '#/cameras';
      const parking = params.get('role') === 'parking';
      const viewer = params.get('role') === 'viewer';
      const session = { user: parking ? parkingUser : viewer ? viewerUser : user, accessToken: parking ? parkingToken : viewer ? viewerToken : token };
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(`<!doctype html><meta charset="utf-8"><script>localStorage.setItem('parktrack.session.v1',${JSON.stringify(JSON.stringify(session))});location.replace('/${dest}');</script>`);
      return;
    }
    if (!url.pathname.startsWith('/api/v1/')) return next();
    const path = url.pathname.slice(7), method = req.method;
    if (path === '/auth/login' && method === 'POST') {
      const { login, password } = await body(req);
      const account = [user, parkingUser].find(account => account.email === login);
      if (!account || password !== 'smoke-password') return json(res, { detail: 'Неверный логин или пароль' }, 401);
      return json(res, { access_token: account === user ? token : parkingToken, token_type: 'bearer', expires_in: 3600, user: account });
    }
    const actor = req.headers.authorization === `Bearer ${token}` ? user
      : req.headers.authorization === `Bearer ${parkingToken}` ? parkingUser
      : req.headers.authorization === `Bearer ${viewerToken}` ? viewerUser : undefined;
    if (!actor) return json(res, { detail: 'Fixture requires authentication' }, 401);
    if (path === '/auth/me') return json(res, actor);
    if (path === '/auth/logout') return res.writeHead(204).end();
    if (actor === parkingUser && path !== '/users/me' && !(method === 'GET' && /^\/zones(?:\/\d+)?$/.test(path))) {
      return json(res, { detail: 'Недостаточно прав' }, 403);
    }
    if (actor === viewerUser && method !== 'GET') return json(res, { detail: 'Недостаточно прав' }, 403);
    if (path === '/cameras/new' && method === 'POST') {
      const camera = { ...await body(req), camera_id: Math.max(0, ...cameras.map(item => item.camera_id)) + 1, created_at: date(0), updated_at: date(0) };
      cameras.push(camera);
      return json(res, camera, 201);
    }
    if (path === '/cameras') return json(res, cameras.filter(camera => (!params.get('q') || (presentation ? camera.title.toLocaleLowerCase('ru').includes(params.get('q').toLocaleLowerCase('ru')) : camera.title.includes(params.get('q')))) && (params.get('is_active') == null || camera.is_active === (params.get('is_active') === 'true'))));
    if (/^\/cameras\/\d+$/.test(path)) {
      const camera = cameras.find(camera => camera.camera_id === Number(path.split('/').pop()));
      if (!camera) return json(res, { detail: 'Not found' }, 404);
      if (method === 'PUT') Object.assign(camera, await body(req), { updated_at: date(0) });
      return json(res, camera);
    }
    if (path === '/zones/new' && method === 'POST') {
      const record = { ...await body(req), zone_id: Math.max(0, ...zones.map(zone => zone.zone_id)) + 1,
        created_at: date(0), updated_at: date(0) };
      zones.push(record);
      return json(res, { zone_id: record.zone_id }, 201);
    }
    if (path === '/zones') return offsetPage(res, zones.filter(zone => !params.get('camera_id') || zone.camera_id === Number(params.get('camera_id'))), params);
    if (/^\/zones\/\d+$/.test(path)) {
      const zone = zones.find(zone => zone.zone_id === Number(path.split('/').pop()));
      if (!zone) return json(res, { detail: 'Not found' }, 404);
      if (method === 'PUT') Object.assign(zone, await body(req), { updated_at: date(0) });
      return json(res, zone);
    }
    if (path === '/users') return offsetPage(res, users, params);
    if (/^\/users\/(?:me|\d+)$/.test(path)) {
      const id = path.endsWith('/me') ? actor.user_id : Number(path.split('/').pop());
      const profile = users.find(user => user.user_id === id);
      if (!profile) return json(res, { detail: 'Not found' }, 404);
      if (method === 'PUT') Object.assign(profile, await body(req));
      return json(res, profile);
    }
    if (path === '/partners') return offsetPage(res, partners, params);
    if (path === '/partners/1') return json(res, partners[0]);
    if (path === '/partners/1/members') return offsetPage(res, members, params);
    if (path === '/sources') return offsetPage(res, sources, params);
    if (path === '/sources/1') return json(res, sources[0]);
    if (/^\/admin\/cameras\/\d+\/snapshot$/.test(path)) return snapshot(res, 1000, false, [640, 360], Number(path.split('/')[3]));
    const analytics = path.replace(/^\/admin\/analytics/, '');
    const cameraDetections = /^\/cameras\/(\d+)\/detections$/.exec(analytics);
    if (analytics === '/detections' || cameraDetections) {
      const cameraId = cameraDetections ? Number(cameraDetections[1]) : undefined;
      if (params.get('group_by') === 'observation') return page(res, filterPresentationDetections(rows, params, cameraId), params);
      return page(res, presentation ? filterPresentationDetections(rows, params, cameraId)
        : cameraId === undefined ? rows : rows.filter(row => row.camera_id === cameraId), params);
    }
    const feedbackDetail = /^\/detections\/(\d+)\/feedback\/(\d+)$/.exec(analytics);
    if (feedbackDetail) {
      const item = fixture.feedback.find(row => row.detection_run_id === Number(feedbackDetail[1]) && row.feedback_id === Number(feedbackDetail[2]));
      return json(res, item ?? { detail: 'Not found' }, item ? 200 : 404);
    }
    const detection = /^\/detections\/(\d+)(?:\/(snapshot|labels|my-feedback|feedback))?$/.exec(analytics);
    if (detection) {
      const [, id, operation] = detection, item = run(id);
      if (!item) return json(res, { detail: 'Not found' }, 404);
      if (operation === 'snapshot' || operation === 'labels') return json(res, { detail: 'Obsolete endpoint: use published storage URLs' }, 503);
      if (operation === 'my-feedback') {
        if (method === 'PUT') {
          const rating = await body(req); const saved = { ...rating, detection_run_id: Number(id), feedback_id: fixture.nextFeedbackId++, created_at: date(0), created_by_user_id: actor.user_id, created_by_email: actor.email, created_by_name: actor.full_name, is_read: false, detection: item };
          fixture.feedback = [saved, ...fixture.feedback.filter(row => row.detection_run_id !== Number(id) || row.created_by_user_id !== actor.user_id)];
          item.my_rating = saved.rating; item.has_feedback = true;
          return json(res, saved);
        }
        return json(res, fixture.feedback.find(row => row.detection_run_id === Number(id) && row.created_by_user_id === actor.user_id) ?? { detail: 'No feedback' }, item.my_rating ? 200 : 404);
      }
      if (operation === 'feedback') return json(res, { items: fixture.feedback.filter(row => row.detection_run_id === Number(id)) });
      return json(res, item);
    }
    if (analytics === '/feedback/read-status' && method === 'PATCH') {
      const { feedback_ids, is_read } = await body(req);
      for (const row of fixture.feedback) if (feedback_ids.includes(row.feedback_id)) row.is_read = is_read;
      return json(res, { updated_count: feedback_ids.length });
    }
    if (analytics === '/feedback') {
      if (method === 'DELETE') { const { feedback_ids } = await body(req); fixture.feedback = fixture.feedback.filter(row => !feedback_ids.includes(row.feedback_id)); return json(res, { updated_count: feedback_ids.length }); }
      const matching = fixture.feedback.filter(row => (!params.get('rating') || row.rating === params.get('rating')) &&
        (!params.get('detection_run_id') || row.detection_run_id === Number(params.get('detection_run_id'))) &&
        (params.get('is_read') === null || row.is_read === (params.get('is_read') === 'true')));
      if (presentation) {
        const matchingRuns = new Set(filterPresentationDetections(rows, params, undefined, true).map(row => row.detection_run_id));
        return page(res, matching.filter(row => matchingRuns.has(row.detection_run_id) && (!params.get('error_type') || row.error_type === params.get('error_type')) && (!params.get('user_id') || row.created_by_user_id === Number(params.get('user_id'))) && (!params.get('from') || row.created_at >= params.get('from')) && (!params.get('to') || row.created_at <= params.get('to'))).sort((a, b) => (params.get('sort') === 'asc' ? 1 : -1) * a.created_at.localeCompare(b.created_at)), params);
      }
      return page(res, matching, params);
    }
    if (analytics === '/detection-lists') {
      if (method === 'POST') { const record = { ...await body(req), list_id: Math.max(0, ...lists.map(list => list.list_id)) + 1, items: [] }; lists.push(record); return json(res, publicList(record), 201); }
      return page(res, lists.filter(list => (!params.get('detection_run_id') || list.items.includes(Number(params.get('detection_run_id')))) && (!presentation || !params.get('search') || list.name.toLocaleLowerCase('ru').includes(params.get('search').toLocaleLowerCase('ru')))).map(publicList), params);
    }
    if (presentation && method === 'DELETE') {
      const itemPath = /^\/detection-lists\/(\d+)\/items\/(\d+|unavailable)$/.exec(analytics);
      if (itemPath) {
        const list = lists.find(item => item.list_id === Number(itemPath[1]));
        if (!list) return json(res, { detail: 'Not found' }, 404);
        if (itemPath[2] === 'unavailable') {
          const count = list.items.length;
          list.items = list.items.filter(id => run(id));
          return json(res, { removed_count: count - list.items.length });
        }
        list.items = list.items.filter(id => id !== Number(itemPath[2]));
        return res.writeHead(204).end();
      }
    }
    const listPath = /^\/detection-lists\/(\d+)(?:\/(items|exports))?$/.exec(analytics);
    if (listPath) {
      const [, id, operation] = listPath, list = lists.find(item => item.list_id === Number(id));
      if (!list) return json(res, { detail: 'Not found' }, 404);
      if (operation === 'items') {
        if (method === 'POST') { list.items = [...new Set([...list.items, ...(await body(req)).detection_run_ids])]; return json(res, { added_count: 1, already_exists_count: 0 }); }
        const listItems = list.items.map(id => ({ detection_run_id: id, added_at: date(0), detection: run(id) }));
        return page(res, presentation ? listItems.filter(item => item.detection && (!params.get('camera_id') || item.detection.camera_id === Number(params.get('camera_id')))).sort((a, b) => (params.get('sort') === 'asc' ? 1 : -1) * a.detection.observed_at.localeCompare(b.detection.observed_at)) : listItems, params);
      }
      if (operation === 'exports') {
        if (method === 'POST') {
          const settings = await body(req); const job = { export_id: jobs.length + 1, status: 'processing', total_detections: list.items.length, processed_detections: 0, skipped_detections: 0, created_at: date(0), expires_at: date(presentation ? -1440 : -60) };
          if (presentation) Object.assign(job, { listId: list.list_id, detectionIds: [...list.items], listName: list.name, settings });
          jobs.push(job); return json(res, job, 202);
        }
        return page(res, presentation ? jobs.filter(job => job.listId === list.list_id).reverse() : jobs, params);
      }
      if (method === 'PATCH') Object.assign(list, await body(req));
      if (presentation && method === 'DELETE') { lists.splice(lists.indexOf(list), 1); return res.writeHead(204).end(); }
      return json(res, publicList(list));
    }
    if (presentation && /^\/detection-exports\/\d+\/download$/.test(analytics)) {
      const job = jobs.find(item => item.export_id === Number(analytics.split('/')[2]));
      if (!job || job.status !== 'completed') return json(res, { detail: 'Archive is not ready' }, 404);
      const archive = presentationArchive(fixture, job);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="parktrack-demo-${job.export_id}.zip"`, 'Cache-Control': 'no-store' });
      return res.end(archive);
    }
    if (/^\/detection-exports\/\d+$/.test(analytics)) { const job = jobs[Number(analytics.split('/').pop()) - 1]; job.status = 'completed'; job.processed_detections = job.total_detections; return json(res, job); }
    if (presentation) {
      const result = presentationAnalytics(analytics, fixture, params);
      if (result !== undefined) return json(res, result);
    }
    if (analytics === '/summary') return json(res, { active_zones_count: zones.length, total_capacity: 20, current_occupied_count: 6,
      current_free_count: 14, avg_confidence: .92, freshest_update_at: date(1), zones: zones.map(zone => ({ zone_id: zone.zone_id,
        camera_id: zone.camera_id, capacity: zone.capacity, occupied_count: zone.occupied, free_count: zone.free_count, last_update_at: date(1) })) });
    if (analytics === '/detector-health') return json(res, { items: zones.map(zone => ({ zone_id: zone.zone_id, camera_id: zone.camera_id,
      capacity: zone.capacity, occupied_count: zone.occupied, free_count: zone.free_count, confidence_avg: .92, status: 'online', last_update_at: date(1) })) });
    if (['/occupancy-history', '/confidence', '/observations-rate', '/occupancy-heatmap'].includes(analytics)) return json(res, {
      points: Array.from({ length: 8 }, (_, i) => ({ ts: date((8 - i) * 5), occupied_count: i + 2, capacity: 20,
        free_count: 18 - i, confidence_avg: .9 + i / 100, observations_count: 7 })) });
    if (['/update-frequency', '/occupancy-forecast', '/forecast-quality'].includes(analytics)) return json(res, { items: [], points: [] });
    res.setHeader('X-Smoke-Unmocked', 'true');
    return json(res, { detail: 'Missing mock endpoint' }, 404);
  });
}
const mock = { name: 'release-smoke', configureServer: installMock, configurePreviewServer: installMock };
const binding = { host: '127.0.0.1', port, strictPort: true };
if (production) {
  await build({ root, build: { outDir, emptyOutDir: true, manifest: true } });
  await preview({ root, plugins: [mock], build: { outDir }, preview: binding });
} else {
  const server = await createServer({ root, plugins: [mock], server: binding });
  await server.listen();
}
console.log(presentation ? `Local demo (synthetic data): http://127.0.0.1:${port}/__demo?page=dashboard&reset=1` : `Local smoke: http://127.0.0.1:${port}/__smoke`);
