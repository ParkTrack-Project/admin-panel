import { ApiRequestError, buildQuery, request, requestBlob } from './http';
import { analyticsApi } from './analytics';

export type Camera = {
  camera_id: number;
  title: string;
  source: string;
  image_width: number;
  image_height: number;
  calib: any | null;
  latitude: number;
  longitude: number;
  partner_id?: number | null;
  created_by_user_id?: number | null;
  is_active?: boolean;
  created_at: string;
  updated_at: string;
};

export type CameraMapItem = {
  camera_id: number;
  title: string;
  latitude: number;
  longitude: number;
  partner_id?: number | null;
  is_active: boolean;
};

export type CreateCameraRequest = {
  title: string;
  source: string;
  image_width: number;
  image_height: number;
  calib?: any | null;
  latitude: number;
  longitude: number;
  partner_id?: number;
};

export type UpdateCameraRequest = {
  title?: string;
  source?: string;
  image_width?: number;
  image_height?: number;
  calib?: any | null;
  latitude?: number;
  longitude?: number;
  partner_id?: number | null;
  is_active?: boolean;
};

export type CamerasNextResponse = {
  camera_id: number;
  source: string;
  image_width: number;
  image_height: number;
  calib?: any | null;
  partner_id?: number | null;
  is_active?: boolean;
};

export type CameraView = 'full' | 'map';

export type CameraBBox = {
  min_longitude: number;
  min_latitude: number;
  max_longitude: number;
  max_latitude: number;
};

export type CameraListFilters = {
  q?: string;
  partner_id?: number;
  is_active?: boolean;
  bbox?: CameraBBox | string;
  view?: CameraView;
};

export type CameraSnapshot = {
  image_url: string;
  captured_at?: string;
  width?: number;
  height?: number;
  variant?: 'live' | 'raw' | 'annotated';
  detection_run_id?: number | string;
};

export type CameraSnapshotMode = 'latest' | 'detection' | 'annotated';

async function getStoredCameraSnapshot(
  cameraId: number,
  mode: Extract<CameraSnapshotMode, 'detection' | 'annotated'>,
  signal?: AbortSignal
): Promise<CameraSnapshot> {
  const response = await analyticsApi.cameraDetections(cameraId, { limit: 1 }, signal);
  const latestDetection = response.items[0];

  if (!latestDetection) {
    throw new ApiRequestError('Для камеры пока нет сохранённых распознаваний.', 404);
  }

  const detection = await analyticsApi.detection(latestDetection.detection_run_id, signal);
  const annotatedUrl = detection.annotated_snapshot_url?.trim();
  const rawUrl = detection.raw_snapshot_url?.trim();
  let imageUrl = mode === 'annotated' ? annotatedUrl : rawUrl;
  const variant = mode === 'annotated' ? 'annotated' : 'raw';
  const available = variant === 'annotated' ? detection.has_annotated_snapshot : detection.has_raw_snapshot;
  if (detection.canonical_detection_run_id != null && (available ?? Boolean(imageUrl))) {
    try {
      const { blob } = await analyticsApi.detectionArtifact(String(detection.canonical_detection_run_id), variant, signal);
      signal?.throwIfAborted();
      imageUrl = URL.createObjectURL(blob);
    } catch (error) {
      // Published detector links are still supported for display when the detector
      // has not supplied storage metadata for the protected artifact endpoint.
      if (!(error instanceof ApiRequestError) || error.status !== 404 || !imageUrl?.startsWith('https://')
        || /\/admin\/analytics\/detections\/[^/]+\/snapshot(?:\?|$)/.test(imageUrl)) throw error;
    }
  } else if (detection.canonical_detection_run_id != null && available === false) imageUrl = undefined;

  if (!imageUrl) {
    const message = mode === 'annotated'
      ? 'Для последнего распознавания нет размеченного снимка.'
      : 'Для последнего распознавания нет исходного снимка.';
    throw new ApiRequestError(message, 404);
  }

  return {
    image_url: imageUrl,
    captured_at: detection.started_at || detection.finished_at || undefined,
    variant,
    detection_run_id: detection.detection_run_id
  };
}

function formatBBox(bbox?: CameraBBox | string) {
  if (!bbox) return undefined;
  if (typeof bbox === 'string') return bbox;
  return [
    bbox.min_longitude,
    bbox.min_latitude,
    bbox.max_longitude,
    bbox.max_latitude
  ].join(',');
}

function cameraListQuery(filters: CameraListFilters = {}) {
  return buildQuery({
    q: filters.q,
    partner_id: filters.partner_id,
    is_active: filters.is_active,
    bbox: formatBBox(filters.bbox),
    view: filters.view
  });
}

export const camerasApi = {
  async list(filters?: CameraListFilters, signal?: AbortSignal) {
    return request<Camera[]>('GET', `/cameras${cameraListQuery(filters)}`, undefined, signal);
  },

  async listMap(filters?: Omit<CameraListFilters, 'view'>) {
    return request<CameraMapItem[]>('GET', `/cameras${cameraListQuery({ ...filters, view: 'map' })}`);
  },

  async get(cameraId: number, signal?: AbortSignal) {
    return request<Camera>('GET', `/cameras/${encodeURIComponent(cameraId)}`, undefined, signal);
  },

  async create(data: CreateCameraRequest) {
    return request<Camera>('POST', '/cameras/new', data);
  },

  async update(cameraId: number, patch: UpdateCameraRequest) {
    return request<Camera>('PUT', `/cameras/${encodeURIComponent(cameraId)}`, patch);
  },

  async delete(cameraId: number) {
    await request<void>('DELETE', `/cameras/${encodeURIComponent(cameraId)}`);
  },

  async getNext() {
    return request<CamerasNextResponse>('GET', '/cameras/next');
  },

  async getSnapshot(cameraId: number, mode: CameraSnapshotMode = 'latest', signal?: AbortSignal): Promise<CameraSnapshot> {
    if (mode !== 'latest') {
      return getStoredCameraSnapshot(cameraId, mode, signal);
    }

    const { blob, headers } = await requestBlob(
      `/admin/cameras/${encodeURIComponent(cameraId)}/snapshot`, signal
    );
    return {
      image_url: URL.createObjectURL(blob),
      captured_at: headers.get('X-Snapshot-Captured-At')
        || headers.get('X-Captured-At')
        || undefined,
      variant: 'live'
    };
  }
};
