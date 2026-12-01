import type { AnalyticsDetectorHealthItem } from '../api/analytics';
import type { Camera } from '../api/cameras';
import { area } from '../geometry/poly';
import type { ParkingZone } from '../types';

export type IssueSeverity = 'critical' | 'warning';
export type OverviewIssue = {
  id: string;
  entity: 'cameras' | 'zones';
  objectId: string;
  title: string;
  kind: string;
  detail?: string;
  severity: IssueSeverity;
  cameraId?: number;
};

export function freshnessLimit(config: string | undefined) {
  const minutes = Number(config);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 10) * 60_000;
}

export function hasFreshObservation(zone: ParkingZone, now: number, maxAge: number) {
  if (zone.is_active === false || !zone.occupancy_updated_at) return false;
  const age = now - Date.parse(zone.occupancy_updated_at);
  return age >= 0 && age <= maxAge;
}

function freePlaces(zone: ParkingZone) {
  const { capacity, free_count: free, occupied } = zone;
  if (!Number.isSafeInteger(capacity) || capacity < 0) return undefined;
  if (free !== undefined && Number.isSafeInteger(free) && free >= 0 && free <= capacity) return free;
  if (occupied !== undefined && Number.isSafeInteger(occupied) && occupied >= 0 && occupied <= capacity) {
    return capacity - occupied;
  }
}

export function contributesToOccupancy(zone: ParkingZone, now: number, maxAge: number) {
  return hasFreshObservation(zone, now, maxAge) && freePlaces(zone) !== undefined;
}

export function overviewOccupancy(zones: ParkingZone[], now: number, maxAge: number) {
  let free = 0;
  let capacity = 0;
  let observedZones = 0;
  for (const zone of zones) {
    if (!hasFreshObservation(zone, now, maxAge)) continue;
    const available = freePlaces(zone);
    if (available === undefined) continue;
    free += available;
    capacity += zone.capacity;
    observedZones++;
  }
  return { free, capacity, observedZones };
}

export function cameraHasCoordinates(camera: Pick<Camera, 'latitude' | 'longitude'>) {
  return Number.isFinite(camera.latitude) && Math.abs(camera.latitude) <= 90
    && Number.isFinite(camera.longitude) && Math.abs(camera.longitude) <= 180;
}

function zoneGeometryGaps(zone: ParkingZone) {
  const image = zone.image_polygon ?? zone.image_quad;
  const ring = zone.geometry?.coordinates[0];
  const map = (ring ?? zone.points.map(point => [point.longitude, point.latitude]))
    .map(([x, y]) => ({ x: typeof x === 'number' ? x : NaN, y: typeof y === 'number' ? y : NaN }));
  const valid = (points: { x: number; y: number }[]) =>
    points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)) && Math.abs(area(points)) > 0;
  const imageMissing = image.length !== 4 || !valid(image);
  const mapMissing = map.length < 4 || !valid(map);
  return imageMissing && mapMissing ? 'Нет контура на кадре и карте'
    : imageMissing ? 'Нет контура на кадре' : mapMissing ? 'Нет контура на карте' : undefined;
}

const detectorIssues = {
  error: { kind: 'Ошибка распознавания', severity: 'critical' },
  offline: { kind: 'Давно нет наблюдений', severity: 'critical' },
  low_confidence: { kind: 'Низкая уверенность', severity: 'warning' }
} as const;

export function overviewIssues(
  cameras: Camera[], zones: ParkingZone[], health: AnalyticsDetectorHealthItem[], now: number, maxAge: number
): OverviewIssue[] {
  const result: OverviewIssue[] = [];
  const names = new Map(cameras.map(camera => [camera.camera_id, camera.title]));
  const healthByZone = new Map(health.map(item => [String(item.zone_id), item]));

  for (const camera of cameras) {
    if (camera.is_active === false || cameraHasCoordinates(camera)) continue;
    result.push({
      id: 'camera-coords-' + camera.camera_id, entity: 'cameras', objectId: String(camera.camera_id),
      title: camera.title, kind: 'Нет координат', severity: 'warning'
    });
  }

  for (const zone of zones) {
    if (zone.is_active === false) continue;
    const objectId = String(zone.id);
    const base = { entity: 'zones' as const, objectId, title: 'Зона #' + objectId, cameraId: zone.camera_id };
    const detector = healthByZone.get(objectId);
    const cameraName = names.get(zone.camera_id) ?? detector?.camera_title ?? 'Камера #' + zone.camera_id;
    const status = detector?.status;
    const healthIssue = status && Object.hasOwn(detectorIssues, status) ? detectorIssues[status as keyof typeof detectorIssues] : undefined;
    const hasObservation = Number.isFinite(Date.parse(zone.occupancy_updated_at ?? ''));
    if (healthIssue) {
      result.push({ ...base, ...healthIssue, id: 'zone-health-' + objectId, detail: cameraName });
    } else if (!hasFreshObservation(zone, now, maxAge)) {
      result.push({
        ...base, id: 'zone-data-' + objectId, kind: hasObservation ? 'Данные устарели' : 'Нет наблюдений',
        detail: cameraName, severity: 'warning'
      });
    }

    const geometry = zoneGeometryGaps(zone);
    if (geometry) {
      result.push({
        ...base, id: 'zone-geometry-' + objectId, kind: 'Неполная разметка',
        detail: cameraName + ' · ' + geometry, severity: 'warning'
      });
    }
  }
  return result.sort((left, right) => Number(right.severity === 'critical') - Number(left.severity === 'critical'));
}
