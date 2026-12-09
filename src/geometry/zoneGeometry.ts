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
  const stored = zone.geometry?.coordinates;
  const legacy = zone.points.flatMap(({ longitude, latitude }) =>
    longitude == null || latitude == null ? [] : [[longitude, latitude] as const]);
  const rings = stored?.length ? stored : legacy.length === zone.points.length ? [legacy] : [];
  const map = rings.map(ring => ring.map(([x, y]) => ({ x, y })));
  const validMap = map.length > 0 && map.every(ring => {
    if (ring.length < 3 || !ring.every(({ x, y }) => Math.abs(x) <= 180 && Math.abs(y) <= 90)) return false;
    const origin = ring[0];
    const area = ring.reduce((sum, point, index) => {
      const next = ring[(index + 1) % ring.length];
      return sum + (point.x - origin.x) * (next.y - origin.y) - (point.y - origin.y) * (next.x - origin.x);
    }, 0);
    return area !== 0;
  });
  return { frame: isZoneQuad(frame) ? frame : undefined, map: validMap ? map : undefined };
}
