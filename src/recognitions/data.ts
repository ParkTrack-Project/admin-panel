import { buildQuery, request } from '@/api/http';
import type { DetectionRunDetail, DetectionRunList } from '@/api/analytics';
import { collections, type CursorPage } from '@/api/detectionCollections';

export type Observation = DetectionRunDetail & { zone_ids?: number[] };
export type Frame = Observation & { id: string; zones: Observation[]; complete: boolean };
export type Period = { from: string; to: string; all: boolean };
export const defaults = {
  status: '',
  confidence: '',
  availability: '',
  rating: '',
  errors: false,
  lists: [] as number[],
};
export type Filters = typeof defaults;

export function periodFor(days = 1, yesterday = false): Period {
  const day = (offset: number) => new Date(Date.now() + 10800000 - offset * 86400000).toISOString().slice(0, 10);
  return { from: day(yesterday ? 1 : days - 1) + 'T00:00', to: day(yesterday ? 1 : 0) + 'T23:59', all: false };
}

export const confidence = (r: Observation) =>
  r.confidence_avg == null || r.status === 'failed' ? '—' : Math.round(r.confidence_avg * 100) + '%';

export function timestamp(row: Observation) {
  const date = new Date(row.observed_at ?? row.started_at ?? '');
  return Number.isFinite(date.getTime()) ? new Date(date.getTime() + 10800000).toISOString().slice(0, 19) : '';
}

export function dateLabel(date: string, short = false) {
  return date
    ? new Date(date.slice(0, 10) + 'T00:00Z')
        .toLocaleDateString('ru-RU', {
          day: 'numeric',
          month: short ? 'short' : 'long',
          year: short ? undefined : 'numeric',
          timeZone: 'UTC',
        })
        .replace(' г.', '')
    : '—';
}

export function observations(camera: number, period: Period, cursor?: string, signal?: AbortSignal) {
  const query = buildQuery({
    group_by: 'observation',
    sort: 'asc',
    limit: 100,
    cursor,
    from: period.all ? undefined : new Date(period.from + ':00+03:00').toISOString(),
    to: period.all ? undefined : new Date(period.to + ':59.999+03:00').toISOString(),
  });
  return request<DetectionRunList>(
    'GET',
    '/admin/analytics/cameras/' + camera + '/detections' + query,
    undefined,
    signal,
  );
}

export function frames(rows: Observation[]) {
  const groups = new Map<string, Map<string, Observation>>();
  for (const row of rows) {
    const id = String(row.canonical_detection_run_id ?? row.detection_run_id);
    const group = groups.get(id) ?? new Map<string, Observation>();
    group.set(String(row.zone_id ?? row.detection_run_id), row);
    groups.set(id, group);
  }
  return Array.from(groups, ([id, group]): Frame => {
    const zones = [...group.values()];
    const first = zones.find((z) => String(z.detection_run_id) === id) ?? zones[0];
    const complete = first.zone_ids?.every((zone) => group.has(String(zone))) ?? true;
    const sum = (key: 'capacity' | 'occupied_count' | 'free_count') =>
      complete && zones.every((z) => z[key] != null) ? zones.reduce((total, z) => total + z[key]!, 0) : null;
    return {
      ...first,
      id,
      zones,
      complete,
      occupied_count: sum('occupied_count'),
      free_count: sum('free_count'),
      capacity: sum('capacity'),
    };
  }).sort((a, b) => timestamp(a).localeCompare(timestamp(b)));
}

export function matches(row: Frame, f: Filters, members: Set<string>) {
  if (f.status && row.status !== f.status) return false;
  if (f.lists.length && !members.has(row.id)) return false;
  if (f.errors && row.my_rating !== 'incorrect' && row.my_rating !== 'partially_correct') return false;
  if (f.rating && Boolean(row.my_rating) !== (f.rating === 'rated')) return false;
  if (f.confidence) {
    const c = row.confidence_avg;
    if (row.status === 'failed' || c == null || f.confidence !== (c < 0.5 ? 'low' : c < 0.8 ? 'medium' : 'high'))
      return false;
  }
  if (!f.availability) return true;
  if (row.status === 'failed' || row.free_count == null || row.occupied_count == null) return false;
  return f.availability === 'free'
    ? row.free_count > 0
    : f.availability === 'vacant'
      ? row.occupied_count === 0
      : row.free_count === 0;
}

export async function pages<T>(read: (cursor?: string) => Promise<CursorPage<T>>, signal: AbortSignal) {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await read(cursor);
    items.push(...page.items);
    if ((page.has_more && !page.next_cursor) || (cursor && cursor === page.next_cursor))
      throw new Error('Не удалось загрузить следующую страницу.');
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return items;
}

export function readLists(signal: AbortSignal, id?: string) {
  return pages((cursor) => collections.lists({ cursor, detection_run_id: id }, signal), signal);
}

export async function readMembers(lists: number[], signal: AbortSignal) {
  const ids = new Set<string>();
  for (const list of lists) {
    const items = await pages((cursor) => collections.items(list, { cursor }, signal), signal);
    for (const item of items) ids.add(String(item.detection?.canonical_detection_run_id ?? item.detection_run_id));
  }
  return ids;
}
