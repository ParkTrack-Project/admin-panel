import type { CursorPage, FeedbackRow } from './detectionCollections';

type Rating = 'incorrect' | 'partially_correct';
type Stream = { rating: Rating; cursor?: string; done: boolean; buffer: FeedbackRow[] };

const runId = (row: FeedbackRow) => String(row.detection.canonical_detection_run_id ?? row.detection.detection_run_id);
const timeKey = (value?: string | null) => {
  const subMillisecond = value?.match(/\.(\d+)(?:Z|[+-])/i)?.[1].padEnd(6, '0').slice(3, 6) ?? '0';
  return Date.parse(value ?? '') * 1000 + Number(subMillisecond);
};

export function uniqueFeedbackRuns(rows: FeedbackRow[]) {
  const seen = new Set<string>();
  return rows.filter(row => {
    const id = runId(row);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Merge two independently cursor-paginated API streams, newest feedback first.
 * The combined cursor is local to the viewer; only the original cursor is sent to the API.
 */
export async function readIncorrectFeedbackPage(
  readPage: (rating: Rating, cursor?: string) => Promise<CursorPage<FeedbackRow>>,
  cursor: string | undefined, signal: AbortSignal, limit = 50, sort: 'asc' | 'desc' = 'desc'
): Promise<CursorPage<FeedbackRow>> {
  const streams: Stream[] = cursor ? JSON.parse(cursor) : [
    { rating: 'incorrect', done: false, buffer: [] },
    { rating: 'partially_correct', done: false, buffer: [] }
  ];
  const items: FeedbackRow[] = [];
  const seen = new Set<string>();
  async function fill(stream: Stream) {
    while (!stream.buffer.length && !stream.done) {
      signal.throwIfAborted();
      const page = await readPage(stream.rating, stream.cursor);
      signal.throwIfAborted();
      if (stream.cursor && page.next_cursor === stream.cursor) throw new Error('Сервер вернул тот же курсор.');
      stream.buffer = page.items;
      stream.cursor = page.next_cursor ?? undefined;
      stream.done = !stream.cursor;
    }
  }
  while (items.length < limit) {
    await Promise.all(streams.map(fill));
    const available = streams.filter(stream => stream.buffer.length);
    if (!available.length) break;
    available.sort((a, b) => {
      const left = a.buffer[0], right = b.buffer[0];
      const order = timeKey(right.created_at) - timeKey(left.created_at)
        || Number(right.feedback_id) - Number(left.feedback_id);
      return sort === 'asc' ? -order : order;
    });
    const row = available[0].buffer.shift()!;
    const id = runId(row);
    if (!seen.has(id)) { seen.add(id); items.push(row); }
  }
  const hasMore = streams.some(stream => stream.buffer.length || !stream.done);
  return { items, has_more: hasMore, next_cursor: hasMore ? JSON.stringify(streams) : undefined };
}
