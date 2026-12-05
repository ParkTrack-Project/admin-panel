import { analyticsApi, type DetectionRunDetail } from './analytics';
import { ApiRequestError, contextReadSignal } from './http';

export type PreviewVariant = 'raw' | 'annotated';

type Entry = {
  ready: Promise<string>;
  objectUrl?: string;
  viewers: number;
  controller: AbortController;
};

const cache = new Map<string, Entry>();
const capacity = 24;

function revoke(entry: Entry) {
  if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
  entry.objectUrl = undefined;
}

export function clearDetectionPreviews() {
  for (const entry of cache.values()) {
    entry.controller.abort();
    revoke(entry);
  }
  cache.clear();
}

export function hasDetectionPreview(detail: DetectionRunDetail, variant: PreviewVariant) {
  return variant === 'raw' ? detail.has_raw_snapshot ?? Boolean(detail.raw_snapshot_url)
    : detail.has_annotated_snapshot ?? Boolean(detail.annotated_snapshot_url);
}

function publishedPreview(detail: DetectionRunDetail, variant: PreviewVariant) {
  const value = variant === 'raw' ? detail.raw_snapshot_url : detail.annotated_snapshot_url;
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !/\/admin\/analytics\/detections\/[^/]+\/snapshot\/?$/.test(url.pathname)) return url.href;
  } catch { /* Only use absolute published URLs. */ }
}

export function acquireDetectionPreview(detail: DetectionRunDetail, variant: PreviewVariant) {
  const scope = contextReadSignal();
  const id = String(detail.canonical_detection_run_id ?? detail.detection_run_id);
  const key = JSON.stringify([id, detail.detection_run_id, variant]);
  let entry = cache.get(key);
  if (entry) {
    cache.delete(key);
  } else {
    const controller = new AbortController();
    const created: Entry = {
      controller,
      viewers: 0,
      ready: analyticsApi.detectionArtifact(id, variant, controller.signal).then(({ blob }) => {
        scope.throwIfAborted();
        controller.signal.throwIfAborted();
        created.objectUrl = URL.createObjectURL(blob);
        return created.objectUrl;
      }).catch(error => {
        if (!controller.signal.aborted && !scope.aborted && error instanceof ApiRequestError && error.status === 404) {
          const url = publishedPreview(detail, variant);
          if (url) return url;
        }
        if (cache.get(key) === created) cache.delete(key);
        scope.removeEventListener('abort', dispose);
        throw error;
      })
    };
    function dispose() {
      if (cache.get(key) === created) cache.delete(key);
      controller.abort();
      revoke(created);
    }
    scope.addEventListener('abort', dispose, { once: true });
    entry = created;
    entry.controller.signal.addEventListener('abort', () => scope.removeEventListener('abort', dispose), { once: true });
  }
  cache.set(key, entry);
  entry.viewers += 1;
  if (cache.size > capacity) {
    const oldest = cache.entries().next().value!;
    cache.delete(oldest[0]);
    if (!oldest[1].viewers) {
      oldest[1].controller.abort();
      revoke(oldest[1]);
    }
  }
  const acquired = entry;
  let released = false;
  return {
    ready: acquired.ready,
    invalidate() {
      if (cache.get(key) === acquired) cache.delete(key);
    },
    release() {
      if (released) return;
      released = true;
      acquired.viewers -= 1;
      if (!acquired.viewers && cache.get(key) !== acquired) {
        acquired.controller.abort();
        revoke(acquired);
      }
    }
  };
}

export function preloadDetectionPreview(detail: DetectionRunDetail, variant: PreviewVariant) {
  if (!hasDetectionPreview(detail, variant)) return;
  const preview = acquireDetectionPreview(detail, variant);
  // A prefetch has no mounted viewer to protect its object URL from eviction.
  preview.release();
  void preview.ready.catch(() => {});
}
