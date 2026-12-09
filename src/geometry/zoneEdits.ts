import type { ParkingZone, PxPoint } from '@/types';
import { isZoneQuad } from './zoneGeometry';

export function mapVertexSlots(zone: ParkingZone): Array<PxPoint | undefined> {
  return zone.points.map(({ longitude, latitude }) => longitude == null || latitude == null
    ? undefined : { x: longitude, y: latitude });
}

export function mapVertices(zone: ParkingZone): PxPoint[] {
  return mapVertexSlots(zone).filter((point): point is PxPoint => point !== undefined);
}

export function isMapQuad(points: PxPoint[]) {
  return points.every(({ x, y }) => Math.abs(x) <= 180 && Math.abs(y) <= 90) && isZoneQuad(points);
}

export function changedZoneFields(zone: ParkingZone, saved: ParkingZone) {
  const frameChanged = JSON.stringify(zone.image_quad) !== JSON.stringify(saved.image_quad);
  const map = mapVertices(zone);
  // Missing legacy geographic vertices retain their original frame indexes.
  // Comparing compacted arrays alone would miss a change of the missing slot.
  const mapChanged = JSON.stringify(mapVertexSlots(zone)) !== JSON.stringify(mapVertexSlots(saved));
  const patch: Partial<ParkingZone> = {};
  if (zone.zone_type !== saved.zone_type) patch.zone_type = zone.zone_type;
  if (zone.capacity !== saved.capacity) patch.capacity = zone.capacity;
  if (zone.pay !== saved.pay) patch.pay = zone.pay;
  if (zone.location_type !== saved.location_type) patch.location_type = zone.location_type;
  if (zone.is_active !== saved.is_active) patch.is_active = zone.is_active;
  if (zone.is_private !== saved.is_private) patch.is_private = zone.is_private;
  if (zone.is_accessible !== saved.is_accessible) patch.is_accessible = zone.is_accessible;
  if (frameChanged) patch.image_polygon = zone.image_quad;
  if (mapChanged && isMapQuad(map)) {
    const ring = map.map(({ x, y }): [number, number] => [x, y]);
    patch.geometry = { type: 'Polygon', coordinates: [[...ring, ring[0]]] };
  }
  return { patch, frameChanged, mapChanged, map };
}

export function zoneHasEdits(zone: ParkingZone, savedZones: ParkingZone[]) {
  const saved = savedZones.find(item => String(item.id) === String(zone.id));
  if (!saved) return true;
  if (zone === saved) return false;
  const changes = changedZoneFields(zone, saved);
  return changes.mapChanged || Object.keys(changes.patch).length > 0;
}
