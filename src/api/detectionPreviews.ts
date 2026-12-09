import type { DetectionRunListItem } from './analytics';
import { detectionArtifactUrl, hasDetectionArtifact, resolveDetectionArtifact } from './detectionArtifacts';
import { contextReadSignal } from './http';

export type PreviewVariant = 'raw' | 'annotated';

const preloaded = new Map<string, HTMLImageElement>();
let scope: AbortSignal | undefined;

export function clearDetectionPreviews() {
  for (const image of preloaded.values()) image.removeAttribute('src');
  preloaded.clear();
  scope?.removeEventListener('abort', clearDetectionPreviews);
  scope = undefined;
}

function previewScope() {
  const current = contextReadSignal();
  if (scope !== current) {
    clearDetectionPreviews();
    scope = current;
    scope.addEventListener('abort', clearDetectionPreviews, { once: true });
  }
  return current;
}

export function hasDetectionPreview(detail: DetectionRunListItem, variant: PreviewVariant) {
  return hasDetectionArtifact(detail, variant);
}

export async function loadDetectionPreview(detail: DetectionRunListItem, variant: PreviewVariant, signal?: AbortSignal, refresh = false) {
  const context = previewScope();
  const active = signal ? AbortSignal.any([context, signal]) : context;
  const { url } = await resolveDetectionArtifact(detail, variant, active, refresh);
  active.throwIfAborted();
  if (!url) throw new Error('Кадр недоступен.');
  return url;
}

export function preloadDetectionPreview(detail: DetectionRunListItem, variant: PreviewVariant) {
  const context = previewScope();
  const url = detectionArtifactUrl(detail, variant);
  if (!url || context.aborted || preloaded.has(url)) return;
  const image = new Image();
  image.referrerPolicy = 'no-referrer';
  image.onerror = () => { if (preloaded.get(url) === image) preloaded.delete(url); };
  preloaded.set(url, image);
  if (preloaded.size > 24) preloaded.delete(preloaded.keys().next().value!);
  image.src = url;
}
