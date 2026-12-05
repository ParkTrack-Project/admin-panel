import { camerasApi, type CameraSnapshot, type CameraSnapshotMode } from './cameras';
import { contextReadSignal } from './http';

const cache = new Map<string, CameraSnapshot>();
const pending = new Map<string, Promise<CameraSnapshot>>();
let scope: AbortSignal | undefined;

function revoke(snapshot?: CameraSnapshot) {
  if (snapshot?.image_url.startsWith('blob:')) URL.revokeObjectURL(snapshot.image_url);
}

function clear() {
  for (const snapshot of cache.values()) revoke(snapshot);
  cache.clear();
  pending.clear();
  scope = undefined;
}

function ensureScope() {
  const current = contextReadSignal();
  if (scope !== current) {
    scope?.removeEventListener('abort', clear);
    clear();
    scope = current;
    current.addEventListener('abort', clear, { once: true });
  }
  return current;
}

export function invalidateCameraSnapshot(cameraId: number, mode: CameraSnapshotMode) {
  const key = `${cameraId}:${mode}`;
  revoke(cache.get(key));
  cache.delete(key);
  pending.delete(key);
}

export function fetchCachedCameraSnapshot(cameraId: number, mode: CameraSnapshotMode, force = false) {
  const signal = ensureScope();
  const key = `${cameraId}:${mode}`;
  if (force) invalidateCameraSnapshot(cameraId, mode);
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return Promise.resolve(cached);
  }
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const request = camerasApi.getSnapshot(cameraId, mode, signal).then(snapshot => {
    if (signal.aborted || pending.get(key) !== request) {
      revoke(snapshot);
      throw new DOMException('Кадр больше не актуален.', 'AbortError');
    }
    cache.set(key, snapshot);
    if (cache.size > 24) {
      const oldest = cache.keys().next().value!;
      revoke(cache.get(oldest));
      cache.delete(oldest);
    }
    return snapshot;
  }).finally(() => { if (pending.get(key) === request) pending.delete(key); });
  pending.set(key, request);
  return request;
}
