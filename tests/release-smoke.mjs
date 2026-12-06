// Local-only fixture for manually exercising the modern API contract. No Dev data.
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = 5192;
process.env.VITE_API_BASE_URL = '/api/v1';
const user = { user_id: 1, full_name: 'Тестовый администратор', email: 'smoke@example.test', global_role: 'admin',
  is_active: true, permissions: ['analytics.view', 'analytics.feedback.view', 'analytics.feedback.create', 'cameras.view', 'zones.view'], partner_memberships: [] };
const token = 'local-smoke-only';
const now = Date.now();
const date = minutes => new Date(now - minutes * 60_000).toISOString();
const cameras = Array.from({ length: 57 }, (_, i) => ({ camera_id: i + 1, title: `Камера ${i + 1}`, source: 'Синтетический кадр',
  image_width: 640, image_height: 360, latitude: 55.75, longitude: 37.62, is_active: i % 7 !== 0, created_at: date(1440), updated_at: date(1) }));
const rows = Array.from({ length: 125 }, (_, i) => ({ detection_run_id: 1000 - i, canonical_detection_run_id: 1000 - i,
  camera_id: 1, zone_id: 1, zone_ids: [1], observed_at: date(i + 1), started_at: date(i + 1), finished_at: date(i + 1),
  status: 'success', model_version: 'fixture-v1', detected_cars_count: i % 7, capacity: 10, occupied_count: i % 7,
  free_count: 10 - i % 7, confidence_avg: .92, processing_time_ms: 250, has_raw_snapshot: true, has_annotated_snapshot: true,
  has_labels: true, has_feedback: i < 3, my_rating: null }));
const run = id => rows.find(row => row.detection_run_id === Number(id));
let feedback = [
  { feedback_id: 4, detection_run_id: 1000, rating: 'incorrect', comment: 'Пропущен автомобиль', error_type: 'false_negative_car', created_at: date(.2) },
  { feedback_id: 3, detection_run_id: 999, rating: 'partially_correct', comment: 'Частичная оценка', error_type: 'wrong_zone_assignment', created_at: date(.4) },
  { feedback_id: 2, detection_run_id: 1000, rating: 'partially_correct', comment: 'Другой отзыв', error_type: 'other', created_at: date(.6) },
  { feedback_id: 1, detection_run_id: 998, rating: 'correct', comment: null, created_at: date(.8) },
].map(row => ({ ...row, is_read: row.feedback_id % 2 === 0, created_by_user_id: 2, created_by_email: 'operator@example.test', created_by_name: 'Тестовый оператор', detection: run(row.detection_run_id) }));
let nextFeedbackId = 5;
const lists = [{ list_id: 1, name: 'Проверка', description: 'Тестовый список', items: [1000, 999, 998] }];
const jobs = [];
function json(res, body, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); }
function page(res, items, params) {
  const cursor = Number(params.get('cursor') || 0), limit = Number(params.get('limit') || 50);
  const next = cursor + limit < items.length ? String(cursor + limit) : null;
  json(res, { items: items.slice(cursor, cursor + limit), next_cursor: next, has_more: next != null });
}
const publicList = ({ items, ...rest }) => ({ ...rest, items_count: items.length });
async function body(req) { let text = ''; for await (const chunk of req) text += chunk; return JSON.parse(text || '{}'); }
function snapshot(res, id, annotated) {
  const tall = id % 2 === 0, width = tall ? 400 : 800, height = tall ? 700 : 350;
  const cars = Array.from({ length: 3 }, (_, i) => `<rect x="${60 + i * 90}" y="${height / 2}" width="65" height="110" rx="10" fill="${['#b36042', '#426e9d', '#e2d7a1'][i]}" ${annotated ? 'stroke="#dcfa58" stroke-width="6"' : ''}/>`).join('');
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
  res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#384649"/><path d="M0 ${height / 3}H${width}" stroke="#fff" stroke-width="4"/>${cars}<text x="20" y="35" fill="white" font-size="24">#${id} ${annotated ? 'annotated' : 'raw'}</text><rect x="4" y="4" width="${width - 8}" height="${height - 8}" fill="none" stroke="#fff" stroke-width="5"/></svg>`);
}
const mock = { name: 'release-smoke', configureServer(server) {
  server.middlewares.use(async (req, res, next) => {
    const url = new URL(req.url, `http://localhost:${port}`), params = url.searchParams;
    if (url.pathname === '/__smoke') {
      const dest = params.get('page') === 'quality' ? '#/quality' : params.get('page') === 'lists' ? '#/detection-lists?listId=1' : '#/cameras';
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><meta charset="utf-8"><script>localStorage.setItem('parktrack.session.v1',${JSON.stringify(JSON.stringify({ user, accessToken: token }))});location.replace('/${dest}');</script>`);
      return;
    }
    if (!url.pathname.startsWith('/api/v1/')) return next();
    const path = url.pathname.slice(7), method = req.method;
    if (req.headers.authorization !== `Bearer ${token}`) return json(res, { detail: 'Fixture requires authentication' }, 401);
    if (path === '/auth/me') return json(res, user);
    if (path === '/cameras') return json(res, cameras.filter(camera => (!params.get('q') || camera.title.includes(params.get('q'))) && (params.get('is_active') == null || camera.is_active === (params.get('is_active') === 'true'))));
    if (/^\/cameras\/\d+$/.test(path)) return json(res, cameras.find(camera => camera.camera_id === Number(path.split('/').pop())));
    if (path === '/zones') return json(res, { items: [], total: 0 });
    if (path === '/partners' || path === '/users' || path === '/sources') return json(res, { items: [], total: 0 });
    if (/^\/admin\/cameras\/\d+\/snapshot$/.test(path)) return snapshot(res, 1000, false);
    const analytics = path.replace(/^\/admin\/analytics/, '');
    if (analytics === '/detections' || /^\/cameras\/\d+\/detections$/.test(analytics)) return page(res, rows, params);
    const detection = /^\/detections\/(\d+)(?:\/(snapshot|labels|my-feedback|feedback))?$/.exec(analytics);
    if (detection) {
      const [, id, operation] = detection, item = run(id);
      if (!item) return json(res, { detail: 'Not found' }, 404);
      if (operation === 'snapshot') return snapshot(res, Number(id), params.get('variant') === 'annotated');
      if (operation === 'labels') return res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Disposition': `attachment; filename="${id}.txt"` }).end('0 0.5 0.5 0.2 0.2\n');
      if (operation === 'my-feedback') {
        if (method === 'PUT') {
          const rating = await body(req); const saved = { ...rating, detection_run_id: Number(id), feedback_id: nextFeedbackId++, created_at: new Date().toISOString(), created_by_user_id: 1, created_by_email: user.email, created_by_name: user.full_name, is_read: false, detection: item };
          feedback = [saved, ...feedback.filter(row => row.detection_run_id !== Number(id) || row.created_by_user_id !== 1)];
          item.my_rating = saved.rating; item.has_feedback = true;
          return json(res, saved);
        }
        return json(res, feedback.find(row => row.detection_run_id === Number(id) && row.created_by_user_id === 1) ?? { detail: 'No feedback' }, item.my_rating ? 200 : 404);
      }
      if (operation === 'feedback') return json(res, { items: feedback.filter(row => row.detection_run_id === Number(id)) });
      return json(res, item);
    }
    if (analytics === '/feedback/read-status' && method === 'PATCH') {
      const { feedback_ids, is_read } = await body(req);
      for (const row of feedback) if (feedback_ids.includes(row.feedback_id)) row.is_read = is_read;
      return json(res, { updated_count: feedback_ids.length });
    }
    if (analytics === '/feedback') {
      if (method === 'DELETE') { const { feedback_ids } = await body(req); feedback = feedback.filter(row => !feedback_ids.includes(row.feedback_id)); return json(res, { updated_count: feedback_ids.length }); }
      return page(res, feedback.filter(row => (!params.get('rating') || row.rating === params.get('rating')) &&
        (!params.get('detection_run_id') || row.detection_run_id === Number(params.get('detection_run_id'))) &&
        (params.get('is_read') === null || row.is_read === (params.get('is_read') === 'true'))), params);
    }
    if (analytics === '/detection-lists') {
      if (method === 'POST') { const record = { ...await body(req), list_id: lists.length + 1, items: [] }; lists.push(record); return json(res, publicList(record), 201); }
      return page(res, lists.filter(list => !params.get('detection_run_id') || list.items.includes(Number(params.get('detection_run_id')))).map(publicList), params);
    }
    const listPath = /^\/detection-lists\/(\d+)(?:\/(items|exports))?$/.exec(analytics);
    if (listPath) {
      const [, id, operation] = listPath, list = lists.find(item => item.list_id === Number(id));
      if (!list) return json(res, { detail: 'Not found' }, 404);
      if (operation === 'items') {
        if (method === 'POST') { list.items = [...new Set([...list.items, ...(await body(req)).detection_run_ids])]; return json(res, { added_count: 1, already_exists_count: 0 }); }
        return page(res, list.items.map(id => ({ detection_run_id: id, added_at: date(0), detection: run(id) })), params);
      }
      if (operation === 'exports') {
        if (method === 'POST') { await body(req); const job = { export_id: jobs.length + 1, status: 'processing', total_detections: list.items.length, processed_detections: 0, skipped_detections: 0, created_at: date(0), expires_at: date(-60) }; jobs.push(job); return json(res, job, 202); }
        return page(res, jobs, params);
      }
      if (method === 'PATCH') Object.assign(list, await body(req));
      return json(res, publicList(list));
    }
    if (/^\/detection-exports\/\d+$/.test(analytics)) { const job = jobs[Number(analytics.split('/').pop()) - 1]; job.status = 'completed'; job.processed_detections = job.total_detections; return json(res, job); }
    if (path.startsWith('/admin/analytics/')) return json(res, { items: [], points: [] });
    return json(res, { detail: 'Missing mock endpoint' }, 404);
  });
} };
const server = await createServer({ root, plugins: [mock], server: { host: '127.0.0.1', port, strictPort: true } });
await server.listen();
console.log(`Local smoke: http://127.0.0.1:${port}/__smoke`);
