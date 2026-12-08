// Illustrative, local-only presentation data. Never used by the real API or
// the regression fixture; all camera frames reuse the repository's sample.
import { readFileSync } from 'node:fs';
import { zipSync } from 'fflate';

const width = 1183;
const height = 511;
const contours = [
  [[145, 145], [310, 152], [332, 245], [151, 262]],
  [[312, 153], [514, 165], [511, 308], [295, 289]],
  [[471, 202], [654, 210], [680, 374], [451, 351]],
  [[718, 234], [1133, 263], [1180, 505], [696, 452]]
];
const titles = [
  'К-018 · Литейный, 14', 'К-023 · Садовая, 17', 'К-031 · Московский, 64',
  'К-042 · Невский, 28', 'К-049 · Резервная', 'К-052 · Дворовая', 'К-055 · Восстания, 5'
];
let sample;
function sampleFrame() {
  return sample ??= readFileSync(new URL('../public/sample.png', import.meta.url));
}

export function preparePresentationFixture(fixture) {
  const { user, users, partners, members, cameras, zones, rows, feedback, lists, jobs, sources, date } = fixture;
  Object.assign(user, { full_name: 'Анна Соколова · демо', email: 'anna@example.test' });
  Object.assign(users[1], { full_name: 'Олег Иванов', email: 'oleg@example.test' });
  Object.assign(users[2], { full_name: 'Мария Орлова', email: 'maria@example.test' });
  Object.assign(partners[0], { legal_name: 'Городские парковки · демо', slug: 'city-parking-demo' });
  for (const member of members) {
    const account = users.find(item => item.user_id === member.user_id);
    if (account) Object.assign(member, { full_name: account.full_name, email: account.email });
  }
  const templateCamera = cameras[0];
  cameras.splice(0, cameras.length, ...titles.map((title, index) => ({
    ...templateCamera, camera_id: index + 1, title, source: 'Демонстрационный кадр',
    image_width: width, image_height: height,
    latitude: index === 5 ? null : 59.9387 + index * .002,
    longitude: index === 5 ? null : 30.3141 + index * .004,
    is_active: index !== 4, updated_at: date(index === 3 ? 38 : 1)
  })));
  const templateZone = zones[0];
  const placements = [1, 1, 1, 1, 2, 2, 3, 4, 5, 6, 7, 7];
  zones.splice(0, zones.length, ...placements.map((cameraId, index) => {
    const capacity = [14, 18, 12, 10, 10, 8, 16, 8, 6, 12, 11, 14][index];
    const occupied = [9, 8, 5, 7, 4, 6, 11, 3, 0, 4, 5, 8][index];
    const camera = cameras[cameraId - 1];
    const longitude = camera.longitude ?? 30.32;
    const latitude = camera.latitude ?? 59.94;
    const lon = longitude + index * .0001;
    return { ...templateZone, zone_id: index + 1, camera_id: cameraId, capacity, occupied,
      free_count: capacity - occupied, is_active: index !== 8, pay: index < 4 ? 80 : 0,
      image_polygon: contours[index % contours.length].map(point => [...point]),
      geometry: [2, 9].includes(index) ? null : { type: 'Polygon', coordinates: [[
        [lon, latitude], [lon + .0002, latitude], [lon + .0002, latitude + .0001],
        [lon, latitude + .0001], [lon, latitude]
      ]] }, occupancy_updated_at: date(index === 6 ? 30 : index === 7 ? 42 : 1), confidence: index === 7 ? .64 : .94 };
  }));
  const detectionZones = zones.filter(zone => cameras.find(camera => camera.camera_id === zone.camera_id)?.is_active);
  for (const [index, row] of rows.entries()) {
    const zone = detectionZones[index % detectionZones.length];
    Object.assign(row, { camera_id: zone.camera_id, zone_id: zone.zone_id, zone_ids: [zone.zone_id], model_version: 'YOLOv12 · v1.8',
      detected_cars_count: Math.max(1, zone.occupied - (index % 3)), capacity: zone.capacity,
      occupied_count: zone.occupied, free_count: zone.free_count, confidence_avg: .9 + (index % 8) * .01 });
  }
  rows.splice(48);
  const comments = ['Пропущен автомобиль у правого края', 'Проверить границы парковочной зоны', 'Блик на лобовом стекле', 'Совпадает с кадром'];
  for (const [index, row] of feedback.entries()) Object.assign(row, { created_by_name: users[1].full_name,
    created_by_email: users[1].email, comment: comments[index] });
  lists.splice(0, lists.length,
    { list_id: 1, name: 'Пропуски на Литейном', description: 'Проверка автомобилей у правого края', items: [1000, 999, 998] },
    { list_id: 2, name: 'Сложные кадры', description: 'Примеры для проверки границ зон', items: [997, 996, 995, 994] },
    { list_id: 3, name: 'Верные примеры', description: 'Контрольная выборка', items: [993, 992, 991, 990, 989] }
  );
  jobs.push({ export_id: 1, status: 'completed', total_detections: 3, processed_detections: 3, skipped_detections: 0,
    created_at: date(75), expires_at: date(-1440), listId: 1, detectionIds: [...lists[0].items], listName: lists[0].name,
    settings: { include_raw: true, include_labels: true, include_annotated: false, include_manifest: true } });
  Object.assign(sources[0], { title: 'Поток распознаваний · Литейный', source_type: 'detector' });
  return fixture;
}

export function presentationSnapshot(fixture, detectionId, annotated, cameraId) {
  const raw = sampleFrame();
  if (!annotated) return { bytes: raw, contentType: 'image/png' };
  const id = cameraId ?? fixture.run(detectionId)?.camera_id ?? 1;
  const zones = fixture.zones.filter(zone => zone.camera_id === id && Array.isArray(zone.image_polygon));
  const overlay = zones.map((zone, index) => {
    const points = zone.image_polygon.map(([x, y]) => `${x},${y}`).join(' ');
    const color = index === 1 ? '#f5d677' : '#b2ffce';
    return `<polygon points="${points}" fill="${color}" fill-opacity=".15" stroke="${color}" stroke-width="3"/>`;
  }).join('');
  return { bytes: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image width="${width}" height="${height}" href="data:image/png;base64,${raw.toString('base64')}"/>${overlay}</svg>`),
    contentType: 'image/svg+xml' };
}

export function filterPresentationDetections(rows, params, cameraId, feedback = false) {
  return rows.filter(row => (!cameraId || row.camera_id === cameraId)
    && (!params.get('camera_id') || row.camera_id === Number(params.get('camera_id')))
    && (!params.get('zone_id') || row.zone_ids.includes(Number(params.get('zone_id'))))
    && (!params.get('detection_run_id') || row.detection_run_id === Number(params.get('detection_run_id')))
    && (!params.get('model_version') || row.model_version.toLowerCase().includes(params.get('model_version').toLowerCase()))
    && (!params.get('status') || row.status === params.get('status'))
    && (feedback || ((!params.get('from') || row.observed_at >= params.get('from')) && (!params.get('to') || row.observed_at <= params.get('to'))
      && (!params.get('rating') || row.my_rating === params.get('rating'))
      && (params.get('has_feedback') === null || row.has_feedback === (params.get('has_feedback') === 'true')))))
    .sort((a, b) => (params.get('sort') === 'asc' ? 1 : -1) * a.observed_at.localeCompare(b.observed_at));
}

function selectedZones(fixture, params) {
  return fixture.zones.filter(zone => (!params.get('zone_id') || zone.zone_id === Number(params.get('zone_id')))
    && (!params.get('camera_id') || zone.camera_id === Number(params.get('camera_id')))
    && (!params.get('partner_id') || zone.partner_id === Number(params.get('partner_id'))));
}

export function presentationAnalytics(kind, fixture, params) {
  const zones = selectedZones(fixture, params);
  const active = zones.filter(zone => zone.is_active !== false);
  const capacity = active.reduce((sum, zone) => sum + zone.capacity, 0);
  const occupied = active.reduce((sum, zone) => sum + (zone.occupied ?? 0), 0);
  const interval = { '5m': 5, '15m': 15, '1h': 60, '1d': 1440 }[params.get('granularity')] ?? 15;
  const now = Date.parse(fixture.date(0));
  const end = Math.min(now, Date.parse(params.get('to') ?? '') || now);
  const start = Date.parse(params.get('from') ?? '') || end - 24 * 60 * 60_000;
  const step = interval * 60_000;
  const count = Math.min(1008, Math.max(0, Math.floor((end - start) / step) + 1));
  const points = Array.from({ length: count }, (_, index) => {
    const ts = end - (count - 1 - index) * step;
    const hour = ts / 3_600_000;
    const ratio = .55 + .22 * Math.sin(hour * Math.PI / 12 - 2.6) + .05 * Math.sin(hour * .91);
    const used = Math.round(capacity * ratio);
    return { ts: new Date(ts).toISOString(), capacity, occupied_count: used,
      free_count: capacity - used, confidence_avg: .91 + .045 * Math.sin(index * .43 + 1), observations_count: 7 + index % 6 };
  });
  if (kind === '/summary') return { active_zones_count: active.length, total_capacity: capacity,
    current_occupied_count: occupied, current_free_count: capacity - occupied,
    avg_occupancy_percent: points.length && capacity ? points.reduce((sum, point) => sum + point.occupied_count / capacity, 0) / points.length : null,
    avg_confidence: .94, freshest_update_at: fixture.date(1), oldest_update_at: fixture.date(42),
    avg_update_interval_sec: 60, max_update_interval_sec: 2520,
    zones: zones.map(zone => ({ zone_id: zone.zone_id, camera_id: zone.camera_id, capacity: zone.capacity,
      occupied_count: zone.occupied, free_count: zone.free_count, last_update_at: zone.occupancy_updated_at, confidence_avg: zone.confidence })) };
  if (kind === '/detector-health') return { items: zones.map(zone => ({
    zone_id: zone.zone_id, camera_id: zone.camera_id, capacity: zone.capacity, occupied_count: zone.occupied, free_count: zone.free_count,
    camera_title: fixture.cameras.find(camera => camera.camera_id === zone.camera_id)?.title,
    confidence_avg: zone.confidence, last_update_at: zone.occupancy_updated_at,
    status: zone.zone_id === 8 ? 'offline' : zone.zone_id === 7 ? 'stale' : 'online'
  })) };
  if (kind === '/update-frequency') return { average_interval_seconds: 60, max_interval_seconds: 2520,
    freshest_update_at: fixture.date(1), oldest_update_at: fixture.date(42) };
  if (kind === '/occupancy-forecast') return { available: capacity > 0, points: Array.from({ length: capacity ? 8 : 0 }, (_, index) => {
    const ts = end + (index + 1) * step;
    const used = Math.round(capacity * (.55 + .22 * Math.sin(ts / 3_600_000 * Math.PI / 12 - 2.6)));
    return { predicted_for: new Date(end + (index + 1) * step).toISOString(), capacity,
      predicted_occupied_count: used, predicted_free_count: capacity - used, predicted_occupancy_percent: used / capacity,
      forecast_created_at: fixture.date(1), model_version: 'Демо · 1.8' };
  }) };
  if (kind === '/forecast-quality') {
    const quality = capacity ? points.slice(-24).map((point, index) => {
      const actual = point.occupied_count / capacity;
      const predicted = Math.min(1, Math.max(0, actual + .08 * Math.sin(index * .62)));
      return { timestamp: point.ts, actual_occupancy_percent: actual, predicted_occupancy_percent: predicted,
        actual_occupied_count: point.occupied_count, predicted_occupied_count: Math.round(predicted * capacity), absolute_error_occupancy_percent: Math.abs(actual - predicted) };
    }) : [];
    return { metrics: { mae_occupied_count: quality.length ? quality.reduce((sum, point) => sum + Math.abs(point.actual_occupied_count - point.predicted_occupied_count), 0) / quality.length : null,
      mae_occupancy_percent: quality.length ? quality.reduce((sum, point) => sum + point.absolute_error_occupancy_percent, 0) / quality.length : null,
      bias_occupancy_percent: quality.length ? quality.reduce((sum, point) => sum + point.predicted_occupancy_percent - point.actual_occupancy_percent, 0) / quality.length : null,
      points_count: quality.length }, points: quality };
  }
  if (['/occupancy-history', '/confidence', '/observations-rate', '/occupancy-heatmap'].includes(kind)) {
    return { avg_confidence: .94, points };
  }
}

export function presentationArchive(fixture, job) {
  const list = fixture.lists.find(item => item.list_id === job.listId);
  const ids = job.detectionIds ?? list?.items ?? [];
  const settings = job.settings ?? {};
  const files = {};
  for (const id of ids) {
    if (settings.include_raw) files[`images/${id}.png`] = sampleFrame();
    if (settings.include_annotated) files[`annotated/${id}.svg`] = presentationSnapshot(fixture, id, true).bytes;
    if (settings.include_labels) files[`labels/${id}.txt`] = Buffer.from('0 0.5 0.5 0.2 0.2\n');
  }
  if (settings.include_manifest) files['manifest.json'] = Buffer.from(JSON.stringify({
    demonstration: true, list: job.listName ?? list?.name, detections: ids
  }, null, 2));
  return zipSync(files);
}
