import type { DetectionRunList } from './analytics';

const runId = (item: DetectionRunList['items'][number]) => item.canonical_detection_run_id ?? item.detection_run_id;
export const canonicalId = (item: DetectionRunList['items'][number]) => String(runId(item));

export function uniqueDetectionRuns(items: DetectionRunList['items']) {
  const unique = new Map<string, DetectionRunList['items'][number]>();
  for (const item of items) {
    const id = runId(item);
    if (!unique.has(String(id))) unique.set(String(id), { ...item, detection_run_id: id });
  }
  return [...unique.values()];
}

export async function refreshDetectionRuns(
  previous: DetectionRunList | undefined,
  readPage: (cursor?: string) => Promise<DetectionRunList>,
  signal: AbortSignal
): Promise<DetectionRunList> {
  let page = await readPage();
  signal.throwIfAborted();
  const fresh = [...page.items];
  const total = page.total;
  if (!previous?.items.length) return { ...page, items: uniqueDetectionRuns(fresh) };

  const loadedIds = new Set(previous.items.map(item => String(runId(item))));
  const cursors = new Set<string>();
  // A burst of new runs can push the loaded range past the first page.
  while (page.next_cursor && !page.items.some(item => loadedIds.has(String(runId(item))))) {
    const cursor = page.next_cursor;
    if (cursors.has(cursor)) throw new Error('Сервер вернул тот же курсор.');
    cursors.add(cursor);
    signal.throwIfAborted();
    page = await readPage(cursor);
    fresh.push(...page.items);
  }

  // An exhausted server page is authoritative. Do not keep deleted runs or
  // rows which no longer match a filter after an access/rating change.
  if (!page.next_cursor) return { ...page, total, items: uniqueDetectionRuns(fresh) };

  const loadedTail = String(runId(previous.items[previous.items.length - 1]));
  const freshCoversTail = fresh.some(item => String(runId(item)) === loadedTail);
  const tail = freshCoversTail || !previous.next_cursor ? page : previous;
  return { ...tail, total, items: uniqueDetectionRuns([...fresh, ...previous.items]) };
}

/** Rebuild the loaded prefix on a changed cursor scope or mutable filter. */
export async function reconcileDetectionRuns(
  previous: DetectionRunList | undefined,
  readPage: (cursor?: string) => Promise<DetectionRunList>,
  signal: AbortSignal
): Promise<DetectionRunList> {
  const target = previous?.items.length ?? 0;
  const items: DetectionRunList['items'] = [];
  const seen = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let page: DetectionRunList;
  do {
    signal.throwIfAborted();
    page = await readPage(cursor);
    signal.throwIfAborted();
    for (const item of uniqueDetectionRuns(page.items)) {
      const id = String(runId(item));
      if (!seen.has(id)) { seen.add(id); items.push(item); }
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error('Сервер вернул тот же курсор.');
    if (cursor) cursors.add(cursor);
  } while (cursor && items.length < target);
  return { ...page, items };
}
