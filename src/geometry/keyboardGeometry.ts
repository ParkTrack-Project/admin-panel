import type { PxPoint } from '@/types';

export type VertexSpace = 'frame' | 'map';
export type VertexBounds = { minX: number; maxX: number; minY: number; maxY: number };
export const MAP_VERTEX_BOUNDS: VertexBounds = { minX: -180, maxX: 180, minY: -90, maxY: 90 };

export function frameVertexBounds(width: number, height: number): VertexBounds {
  return { minX: 0, maxX: Math.max(0, width - 1), minY: 0, maxY: Math.max(0, height - 1) };
}

export function vertexInBounds(point: PxPoint, bounds: VertexBounds) {
  return Number.isFinite(point.x) && Number.isFinite(point.y)
    && point.x >= bounds.minX && point.x <= bounds.maxX
    && point.y >= bounds.minY && point.y <= bounds.maxY;
}

export function clampVertex(point: PxPoint, bounds: VertexBounds): PxPoint {
  return { x: Math.max(bounds.minX, Math.min(bounds.maxX, point.x)),
    y: Math.max(bounds.minY, Math.min(bounds.maxY, point.y)) };
}

export function sameVertex(a: PxPoint | undefined, b: PxPoint | undefined) {
  return a === b || Boolean(a && b && a.x === b.x && a.y === b.y);
}

export function nudgeVertex(point: PxPoint, key: string, fast: boolean, space: VertexSpace, bounds: VertexBounds): PxPoint | undefined {
  const step = (space === 'map' ? .00001 : 1) * (fast ? 10 : 1);
  // Image Y grows downward; latitude grows northward.
  const vertical = space === 'map' ? -step : step;
  const delta: Record<string, PxPoint> = {
    ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 },
    ArrowUp: { x: 0, y: -vertical }, ArrowDown: { x: 0, y: vertical }
  };
  const direction = delta[key];
  if (!direction) return undefined;
  const next = clampVertex({ x: point.x + direction.x, y: point.y + direction.y }, bounds);
  // Avoid accumulating binary floating point noise over repeated nudges.
  return space === 'map' ? { x: direction.x ? Number(next.x.toFixed(8)) : next.x,
    y: direction.y ? Number(next.y.toFixed(8)) : next.y } : next;
}

export function vertexIndex(index: number, count: number) {
  return Math.max(0, Math.min(count - 1, Number.isInteger(index) ? index : 0));
}

export function nextSelection(index: number, count: number, key: string): number | undefined {
  if (!count) return undefined;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'PageDown') return index < 0 ? 0 : (index + 1) % count;
  if (key === 'PageUp') return index < 0 ? count - 1 : (index + count - 1) % count;
  return undefined;
}

export function describeVertex(point: PxPoint, space: VertexSpace) {
  const format = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: space === 'map' ? 8 : 2, useGrouping: false });
  return space === 'map' ? `Долгота ${format(point.x)}, широта ${format(point.y)}`
    : `X ${format(point.x)}, Y ${format(point.y)} px`;
}

// Physical Latin shortcut keys remain usable with a Russian keyboard layout.
// The key fallback supports synthetic/assistive keyboard events without code.
export function shortcutKey(event: { key: string; code?: string }) {
  return event.code && /^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
}
