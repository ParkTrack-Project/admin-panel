import { analyticsApi, type DetectionRunListItem } from './analytics';

export type DetectionArtifactKind = 'raw' | 'annotated' | 'labels';

export function publishedArtifactUrl(value?: string | null): string | undefined {
  const link = value?.trim();
  if (!link) return undefined;
  try {
    const url = new URL(link);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password
      || /\/admin\/analytics\/detections\/[^/]+\/(snapshot|labels)\/?$/.test(url.pathname)) return undefined;
    return link;
  } catch {
    return undefined;
  }
}

export function detectionArtifactUrl(detail: DetectionRunListItem, kind: DetectionArtifactKind) {
  return publishedArtifactUrl(kind === 'raw' ? detail.raw_snapshot_url
    : kind === 'annotated' ? detail.annotated_snapshot_url : detail.yolo_labels_url);
}

export function hasDetectionArtifact(detail: DetectionRunListItem, kind: DetectionArtifactKind) {
  const flag = kind === 'raw' ? detail.has_raw_snapshot : kind === 'annotated' ? detail.has_annotated_snapshot : detail.has_labels;
  const link = kind === 'raw' ? detail.raw_snapshot_url : kind === 'annotated' ? detail.annotated_snapshot_url : detail.yolo_labels_url;
  return Boolean(detectionArtifactUrl(detail, kind)) || flag === true || (flag !== false && link === undefined);
}

export async function resolveDetectionArtifact(item: DetectionRunListItem, kind: DetectionArtifactKind, signal?: AbortSignal, refresh = false) {
  signal?.throwIfAborted();
  const url = detectionArtifactUrl(item, kind);
  if (!refresh && (url || !hasDetectionArtifact(item, kind))) return { detail: item, url };
  const id = item.canonical_detection_run_id ?? item.detection_run_id;
  const detail = await analyticsApi.detection(id, signal);
  signal?.throwIfAborted();
  if (detail.camera_id !== item.camera_id || (String(detail.canonical_detection_run_id ?? detail.detection_run_id) !== String(id)
    && String(detail.detection_run_id) !== String(item.detection_run_id))) {
    throw new Error('Сервер вернул данные другого распознавания.');
  }
  return { detail, url: detectionArtifactUrl(detail, kind) };
}

export function fetchPublishedArtifact(url: string, signal?: AbortSignal) {
  const link = publishedArtifactUrl(url);
  if (!link) throw new Error('Ссылка на файл недоступна.');
  return fetch(link, { credentials: 'omit', mode: 'cors', referrerPolicy: 'no-referrer', signal });
}

export function artifactFileExtension(kind: DetectionArtifactKind, contentType: string, url: string) {
  const type = contentType.split(';')[0].trim().toLowerCase();
  const unspecified = !type || type === 'application/octet-stream';
  if (kind === 'labels') return unspecified || type === 'text/plain' ? 'txt' : undefined;
  const extensions: Record<string, string> = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg'
  };
  if (!unspecified) return extensions[type];
  const extension = new URL(url).pathname.match(/\.(jpg|jpeg|png|webp|gif|avif|svg)$/i)?.[1].toLowerCase();
  return extension === 'jpeg' ? 'jpg' : extension ?? 'jpg';
}
