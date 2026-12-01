import type { ParkingZone, PxPoint } from '@/types';

export function isZoneQuad(points: PxPoint[]): points is [PxPoint, PxPoint, PxPoint, PxPoint] {
  if (points.length !== 4 || !points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return false;

  const turns = points.map((a, index) => {
    const b = points[(index + 1) % 4];
    const c = points[(index + 2) % 4];
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  });
  return turns.every(turn => turn > 0) || turns.every(turn => turn < 0);
}

export function zoneGeometry(zone: ParkingZone) {
  const frame = zone.image_polygon ?? zone.image_quad;
  const map = zone.points.flatMap(({ latitude, longitude }) =>
    latitude != null && longitude != null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
      ? [{ x: longitude, y: latitude }] : []);
  return { frame: isZoneQuad(frame) ? frame : undefined, map: isZoneQuad(map) ? map : undefined };
}
