import { buildQuery, request, requestBinary } from './http';
import type { DetectionFeedback, DetectionRunDetail } from './analytics';

export type CursorPage<T> = { items: T[]; next_cursor?: string | null; has_more?: boolean };
export type DetectionList = { list_id: number; name: string; description: string | null; items_count: number };
export type ListItem = { detection_run_id: number; detection: DetectionRunDetail; added_at: string };
export type ExportOptions = { include_raw: boolean; include_labels: boolean; include_annotated: boolean; include_manifest: boolean; skip_missing: boolean };
export type ExportJob = { export_id: number; status: 'queued' | 'processing' | 'completed' | 'failed' | 'expired';
  total_detections: number; processed_detections: number; skipped_detections: number; created_at: string;
  expires_at?: string | null; error_message?: string | null; error_code?: string | null; failed_detection_run_id?: number | null };
export type FeedbackRow = DetectionFeedback & { detection: DetectionRunDetail };
type Params = Record<string, string | number | boolean | undefined>;
const root = '/admin/analytics';
const lists = root + '/detection-lists';
const exportPath = (id: number) => root + '/detection-exports/' + id;

function page<T>(path: string, params: Params, signal?: AbortSignal) {
  return request<CursorPage<T>>('GET', path + buildQuery({ limit: 50, ...params }), undefined, signal);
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

export const collections = {
  lists: (params: Params, signal?: AbortSignal) => page<DetectionList>(lists, params, signal),
  get: (id: number, signal?: AbortSignal) => request<DetectionList>('GET', lists + '/' + id, undefined, signal),
  create: (body: { name: string; description: string | null }) => request<DetectionList>('POST', lists, body),
  edit: (id: number, body: { name: string; description: string | null }) => request<DetectionList>('PATCH', lists + '/' + id, body),
  remove: (id: number) => request<void>('DELETE', lists + '/' + id),
  items: (id: number, params: Params, signal?: AbortSignal) => page<ListItem>(lists + '/' + id + '/items', params, signal),
  add: (id: number, runs: number[]) => request<{ added_count: number; already_exists_count: number }>('POST',
    lists + '/' + id + '/items', { detection_run_ids: runs }),
  removeItem: (list: number, run: number) => request<void>('DELETE', lists + '/' + list + '/items/' + run),
  cleanup: (id: number) => request<{ removed_count: number }>('DELETE', lists + '/' + id + '/items/unavailable'),
  exports: (id: number, params: Params, signal?: AbortSignal) => page<ExportJob>(lists + '/' + id + '/exports', params, signal),
  startExport: (id: number, body: ExportOptions) => request<ExportJob>('POST', lists + '/' + id + '/exports', body),
  exportStatus: (id: number, signal?: AbortSignal) => request<ExportJob>('GET', exportPath(id), undefined, signal),
  download: (id: number) => requestBinary(exportPath(id) + '/download'),
  feedback: (params: Params, signal?: AbortSignal) => page<FeedbackRow>(root + '/feedback', params, signal),
  setFeedbackRead: (ids: number[], is_read: boolean) => request<{ updated_count: number }>('PATCH', root + '/feedback/read-status', { feedback_ids: ids, is_read }),
  deleteFeedback: (ids: number[]) => request<{ updated_count: number }>('DELETE', root + '/feedback', { feedback_ids: ids })
};

/** The cursors for one run are sequential, but different runs are independent. */
export async function countDetectionListMemberships(runs: number[], signal?: AbortSignal) {
  const ids = [...new Set(runs)];
  const counts: Record<number, number> = {};
  let index = 0;
  let failed = false;
  async function worker() {
    try {
      while (!failed && index < ids.length) {
        signal?.throwIfAborted();
        const run = ids[index++];
        const lists = new Set<number>();
        let cursor: string | undefined;
        do {
          if (failed) return;
          signal?.throwIfAborted();
          const page = await collections.lists({ detection_run_id: run, cursor }, signal);
          signal?.throwIfAborted();
          for (const list of page.items) lists.add(list.list_id);
          cursor = page.next_cursor ?? undefined;
        } while (cursor);
        for (const id of lists) counts[id] = (counts[id] ?? 0) + 1;
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  await Promise.all(Array.from({ length: Math.min(ids.length, 4) }, worker));
  return counts;
}

export async function addDetectionListBatches(listId: number, runs: number[], signal?: AbortSignal) {
  const failed: number[] = [];
  let error: unknown;
  for (let offset = 0; offset < runs.length; offset += 1000) {
    signal?.throwIfAborted();
    const batch = runs.slice(offset, offset + 1000);
    try {
      await collections.add(listId, batch);
    } catch (reason) {
      if (!failed.length) error = reason;
      failed.push(...batch);
    }
  }
  return { failed, error };
}
