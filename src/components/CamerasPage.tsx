import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { api, Camera, CameraSnapshot, CreateCameraRequest } from '@/api/client';
import { Button, Field, Input, Select, Textarea } from './UiKit';
import { BulkActionBar, BulkSelectionCheckbox } from './BulkActionBar';
import { navigate, routeHref, routeQuery } from '@/router/routes';
import { analyticsReturnHref } from '@/router/analyticsViewState';
import { cameraHasCoordinates, freshnessLimit } from '@/dashboard/overview';
import { listAllZones } from '@/api/zones';
import { readPreference, writePreference } from '@/preferences/localPreferences';
import type { ParkingZone } from '@/types';
import '@/styles/registry.css';
import '@/styles/cameras.css';
import { confirmPendingChanges, usePendingChanges } from '@/router/pendingChanges';
import { useShellPageInfo } from '@/layout/shellPageInfo';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useSessionStore } from '@/auth/sessionStore';
import { fitYandexMap, yandexPoint, type YandexPoint } from '@/maps/yandex';
import { useYandexMap } from '@/maps/useYandexMap';
import { type CameraSnapshotMode } from '@/api/cameras';
import {
  CAMERA_SNAPSHOT_MODE_CONTENT,
  CameraSnapshotModeSelector,
  canViewCameraSnapshotMode,
  defaultCameraSnapshotMode
} from './CameraSnapshotModeSelector';

const CameraAnalytics = lazy(() => import('@/pages/AnalyticsPage').then(module => ({ default: module.CameraAnalyticsPage })));
const CameraDetections = lazy(() => import('@/pages/AnalyticsPage').then(module => ({ default: module.CameraDetectionPanel })));
const cameraTabs = ['Обзор', 'Парковочные зоны', 'Распознавания', 'Аналитика', 'Настройки'] as const;

function hasCoordinates(latitude?: number | null, longitude?: number | null): latitude is number {
  return typeof latitude === 'number'
    && Number.isFinite(latitude)
    && typeof longitude === 'number'
    && Number.isFinite(longitude);
}

type SnapshotState = {
  loading: boolean;
  error?: string;
  data?: CameraSnapshot;
};

function snapshotCacheKey(cameraId: number, mode: CameraSnapshotMode) {
  return `${cameraId}:${mode}`;
}

function revokeSnapshotData(data?: CameraSnapshot) {
  if (data?.image_url?.startsWith('blob:')) {
    URL.revokeObjectURL(data.image_url);
  }
}

type CameraEditorState = {
  title: string;
  source: string;
  imageWidth: string;
  imageHeight: string;
  latitude: string;
  longitude: string;
  calib: string;
  isActive: boolean;
};

type CameraSaveState = {
  loading: boolean;
  error?: string;
};

function formatDate(dateStr?: string): string {
  if (!dateStr) return '—';
  try {
    return new Date(dateStr).toLocaleString('ru-RU');
  } catch {
    return dateStr;
  }
}

function cameraToEditor(camera: Camera): CameraEditorState {
  return {
    title: camera.title || '',
    source: camera.source || '',
    imageWidth: String(camera.image_width ?? ''),
    imageHeight: String(camera.image_height ?? ''),
    latitude: String(camera.latitude ?? ''),
    longitude: String(camera.longitude ?? ''),
    calib: camera.calib ? JSON.stringify(camera.calib, null, 2) : '',
    isActive: camera.is_active !== false
  };
}

function normalizeEditor(editor: CameraEditorState) {
  return {
    title: editor.title.trim(),
    source: editor.source.trim(),
    imageWidth: editor.imageWidth.trim(),
    imageHeight: editor.imageHeight.trim(),
    latitude: editor.latitude.trim(),
    longitude: editor.longitude.trim(),
    calib: editor.calib.trim(),
    isActive: editor.isActive
  };
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function cameraMapPoint(camera?: Camera): YandexPoint | null {
  if (!camera || !hasCoordinates(camera.latitude, camera.longitude)) return null;
  return yandexPoint(camera.latitude, camera.longitude);
}

function YandexCamerasMap({
  cameras,
  selectedId,
  onSelect,
  onHover,
  onOpenLabeler
}: {
  cameras: Camera[];
  selectedId?: number;
  onSelect: (cameraId: number) => void;
  onHover: (cameraId?: number) => void;
  onOpenLabeler: (camera: Camera) => void;
}) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const viewport = useRef<{ map: unknown; selected?: number; centered: boolean }>();
  const selectedCamera = cameras.find(camera => camera.camera_id === selectedId);
  const firstCamera = cameras.find(camera => hasCoordinates(camera.latitude, camera.longitude));
  const center = cameraMapPoint(selectedCamera) ?? cameraMapPoint(firstCamera) ?? yandexPoint(59.9386, 30.3141);
  const { ymaps, map, loading, error } = useYandexMap(mapRef, {
    center,
    zoom: selectedCamera ? 17 : 14,
    syncView: false
  });

  useEffect(() => {
    if (!map || !mapRef.current) return;

    const fitMapToContainer = () => {
      map.container.fitToViewport();
    };
    const observer = new ResizeObserver(fitMapToContainer);
    observer.observe(mapRef.current);
    fitMapToContainer();

    return () => observer.disconnect();
  }, [map]);

  useEffect(() => {
    if (!map) return;
    const previous = viewport.current;
    if (previous && previous.map === map && previous.selected === selectedId && previous.centered) return;
    const selectedPoint = cameraMapPoint(selectedCamera);
    if (selectedPoint) {
      viewport.current = { map, selected: selectedId, centered: true };
      map.setCenter(selectedPoint, 17);
      return;
    }

    const points = cameras
      .map(cameraMapPoint)
      .filter((point): point is YandexPoint => Boolean(point));
    if (previous && previous.map === map && previous.centered) {
      viewport.current = { map, selected: selectedId, centered: true };
      return;
    }
    viewport.current = { map, selected: selectedId, centered: points.length > 0 };
    if (points.length) {
      fitYandexMap(map, points, 14);
      return;
    }
    map.setCenter(yandexPoint(59.9386, 30.3141), 14);
  }, [map, cameras, selectedId, selectedCamera]);

  useEffect(() => {
    if (!ymaps || !map) return;

    const collection = ymaps.Clusterer
      ? new ymaps.Clusterer({ groupByCoordinates: false, gridSize: 64 })
      : new ymaps.GeoObjectCollection();
    cameras
      .filter(camera => hasCoordinates(camera.latitude, camera.longitude))
      .forEach(camera => {
        const isSelected = camera.camera_id === selectedId;
        const isActive = camera.is_active !== false;
        const color = !isActive ? '#ff4d4f' : isSelected ? '#ff7a45' : '#2f54eb';
        const placemark = new ymaps.Placemark(
          yandexPoint(camera.latitude, camera.longitude),
          {
            hintContent: camera.title,
            balloonContent: `
              <div class="yandex-map-balloon">
                <div class="yandex-map-balloon-title">${escapeHtml(camera.title)}</div>
                <div class="small">ID: ${camera.camera_id}</div>
                <button type="button" class="button primary yandex-map-balloon-action" data-yandex-camera-labeler="${camera.camera_id}">
                  Разметка
                </button>
              </div>
            `
          },
          {
            preset: 'islands#circleDotIcon',
            iconColor: color
          }
        );

        placemark.events.add('click', () => onSelect(camera.camera_id));
        placemark.events.add('mouseenter', () => onHover(camera.camera_id));
        placemark.events.add('mouseleave', () => onHover(undefined));
        collection.add(placemark);
      });

    map.geoObjects.add(collection);
    return () => {
      map.geoObjects.remove(collection);
    };
  }, [ymaps, map, cameras, selectedId, onSelect, onHover]);

  useEffect(() => {
    function onBalloonAction(event: MouseEvent) {
      const target = event.target instanceof Element
        ? event.target.closest('[data-yandex-camera-labeler]')
        : null;
      if (!target) return;
      const cameraId = Number((target as HTMLElement).dataset.yandexCameraLabeler);
      const camera = cameras.find(item => item.camera_id === cameraId);
      if (camera) {
        onOpenLabeler(camera);
      }
    }

    document.addEventListener('click', onBalloonAction);
    return () => document.removeEventListener('click', onBalloonAction);
  }, [cameras, onOpenLabeler]);

  return (
    <div className="yandex-map-host" ref={mapRef}>
      {loading && <div className="map-status-overlay">Загрузка Яндекс.Карт...</div>}
      {error && <div className="map-status-overlay error">{error}</div>}
    </div>
  );
}

type MediaSize = {
  width: number;
  height: number;
};

function probeImageSize(source: string): Promise<MediaSize> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
        return;
      }
      reject(new Error('Image dimensions are empty.'));
    };
    img.onerror = () => reject(new Error('Image source is not readable as an image.'));
    img.src = source;
  });
}

function probeVideoSize(source: string): Promise<MediaSize> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
    };

    video.preload = 'metadata';
    video.muted = true;
    video.crossOrigin = 'anonymous';
    video.onloadedmetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const size = { width: video.videoWidth, height: video.videoHeight };
        cleanup();
        resolve(size);
        return;
      }
      cleanup();
      reject(new Error('Video dimensions are empty.'));
    };
    video.onerror = () => {
      cleanup();
      reject(new Error('Video source is not readable in browser.'));
    };
    video.src = source;
  });
}

async function detectMediaSize(source: string): Promise<MediaSize> {
  try {
    return await probeImageSize(source);
  } catch {
    return probeVideoSize(source);
  }
}

export default function CamerasPage() {
  const store = useStore();
  const { setViewMode, setCamera, loadCameraMeta, cameraId, setLabelerReturnRoute } = store;
  const notifySuccess = useFeedbackStore(state => state.success);
  const confirmAction = useFeedbackStore(state => state.confirm);
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const canViewStoredSnapshots = useSessionStore(state => state.hasPermission('analytics.view'));
  const canViewLiveSnapshot = useSessionStore(state => state.hasPermission('admin.monitoring.view'));
  const canCreateCamera = useSessionStore(state => state.hasPermission('cameras.create'));
  const canEditCamera = useSessionStore(state => state.hasPermission('cameras.update'));
  const canDeleteCamera = useSessionStore(state => state.hasPermission('cameras.delete'));
  const query = routeQuery();
  const backToAnalytics = analyticsReturnHref(query.get('fromAnalytics'));
  const requestedCamera = useRef(Number(query.get('cameraId')) || undefined);
  const [withoutCoordinates, setWithoutCoordinates] = useState(query.get('attention') === 'coordinates');
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [selectedId, setSelectedId] = useState<number | undefined>();
  const [hoverId, setHoverId] = useState<number | undefined>();
  const [linkedZones, setLinkedZones] = useState<Map<number, ParkingZone[]>>();
  const [zonesError, setZonesError] = useState(false);
  const [registryMode, setRegistryMode] = useState<'table' | 'map'>(() => readPreference('camera-view') === 'map' ? 'map' : 'table');
  const [mapOpened, setMapOpened] = useState(registryMode === 'map');
  const [tab, setTab] = useState<(typeof cameraTabs)[number]>(query.get('tab') === 'settings' ? 'Настройки' : 'Обзор');
  const [sort, setSort] = useState('name');
  const mapWorkspace = useRef<HTMLDivElement>(null);
  const canViewZones = useSessionStore(state => state.hasPermission('zones.view'));
  const canViewAnalytics = useSessionStore(state => state.hasPermission('analytics.view') || state.hasPermission('admin.analytics.view'));
  const [showAddCamera, setShowAddCamera] = useState(canCreateCamera && query.get('create') === '1');
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [selectedCameraIds, setSelectedCameraIds] = useState<Set<number>>(() => new Set());
  const [filters, setFilters] = useState({
    q: '',
    isActive: query.get('status') === 'inactive' ? 'inactive' : query.get('status') === 'active' ? 'active' : 'all'
  });
  const snapshotPreviewRef = useRef<HTMLDivElement | null>(null);
  const snapshotCacheRef = useRef<Map<string, CameraSnapshot>>(new Map());
  const snapshotRequestsRef = useRef<Map<string, Promise<CameraSnapshot>>>(new Map());
  const snapshotCacheAliveRef = useRef(true);
  const [snapshot, setSnapshot] = useState<SnapshotState>({ loading: false });
  const [snapshotReloadKey, setSnapshotReloadKey] = useState(0);
  const [snapshotMode, setSnapshotMode] = useState<CameraSnapshotMode>(
    () => defaultCameraSnapshotMode({ canViewStoredSnapshots, canViewLiveSnapshot })
  );
  const [isSnapshotFullscreen, setIsSnapshotFullscreen] = useState(false);
  const [editor, setEditor] = useState<CameraEditorState | null>(null);
  const [saveState, setSaveState] = useState<CameraSaveState>({ loading: false });

  const selectedCamera = useMemo(
    () => cameras.find(cam => cam.camera_id === selectedId),
    [cameras, selectedId]
  );
  const visibleCameraIds = useMemo(
    () => cameras.map(cam => cam.camera_id),
    [cameras]
  );
  const hasEditorChanges = useMemo(() => {
    if (!selectedCamera || !editor) return false;
    return JSON.stringify(normalizeEditor(editor)) !== JSON.stringify(normalizeEditor(cameraToEditor(selectedCamera)));
  }, [selectedCamera, editor]);
  usePendingChanges(hasEditorChanges);
  useShellPageInfo({ count: loading || error ? undefined : cameras.length });
  const selectCamera = useCallback(async (id: number) => {
    if (hasEditorChanges && !await confirmPendingChanges()) return;
    setSelectedId(id);
  }, [hasEditorChanges]);

  useEffect(() => {
    return () => {
      snapshotCacheAliveRef.current = false;
      for (const cachedSnapshot of snapshotCacheRef.current.values()) {
        revokeSnapshotData(cachedSnapshot);
      }
      snapshotCacheRef.current.clear();
      snapshotRequestsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const access = { canViewStoredSnapshots, canViewLiveSnapshot };
    if (!canViewCameraSnapshotMode(snapshotMode, access)) {
      setSnapshotMode(defaultCameraSnapshotMode(access));
    }
  }, [canViewLiveSnapshot, canViewStoredSnapshots, snapshotMode]);

  function fetchSnapshot(cameraId: number, mode: CameraSnapshotMode) {
    const key = snapshotCacheKey(cameraId, mode);
    const cached = snapshotCacheRef.current.get(key);
    if (cached) return Promise.resolve(cached);

    const inFlight = snapshotRequestsRef.current.get(key);
    if (inFlight) return inFlight;

    let request: Promise<CameraSnapshot>;
    request = api.getSnapshot(cameraId, mode).then(data => {
      if (!snapshotCacheAliveRef.current) {
        revokeSnapshotData(data);
        return data;
      }

      if (snapshotRequestsRef.current.get(key) !== request) {
        revokeSnapshotData(data);
        return data;
      }

      const previous = snapshotCacheRef.current.get(key);
      if (previous && previous.image_url !== data.image_url) {
        revokeSnapshotData(previous);
      }
      snapshotCacheRef.current.set(key, data);
      return data;
    }).finally(() => {
      if (snapshotRequestsRef.current.get(key) === request) {
        snapshotRequestsRef.current.delete(key);
      }
    });

    snapshotRequestsRef.current.set(key, request);
    return request;
  }

  function refreshCurrentSnapshot() {
    if (selectedCamera) {
      const key = snapshotCacheKey(selectedCamera.camera_id, snapshotMode);
      const cached = snapshotCacheRef.current.get(key);
      revokeSnapshotData(cached);
      snapshotCacheRef.current.delete(key);
      snapshotRequestsRef.current.delete(key);
    }
    setSnapshotReloadKey(key => key + 1);
  }

  async function loadCameras(coordinatesFilter = withoutCoordinates) {
    setLoading(true);
    setError(undefined);
    try {
      const loaded = await api.listCameras({
        q: filters.q || undefined,
        is_active: filters.isActive === 'all' ? undefined : filters.isActive === 'active',
        partner_id: currentPartnerId
      });
      const list = coordinatesFilter ? loaded.filter(camera => !cameraHasCoordinates(camera)) : loaded;
      const preferred = requestedCamera.current;
      requestedCamera.current = undefined;
      setCameras(list);
      setSelectedId(current => {
        if (preferred && list.some(cam => cam.camera_id === preferred)) return preferred;
        if (current && list.some(cam => cam.camera_id === current)) return current;
        const storedCameraId = cameraId ? parseInt(cameraId, 10) : undefined;
        if (storedCameraId && list.some(cam => cam.camera_id === storedCameraId)) return storedCameraId;
        return list[0]?.camera_id;
      });
    } catch (e: any) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCameras();
  }, [currentPartnerId]);

  useEffect(() => {
    setSelectedCameraIds(prev => {
      const visible = new Set(visibleCameraIds);
      const next = new Set([...prev].filter(id => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visibleCameraIds]);

  useEffect(() => {
    function onFullscreenChange() {
      setIsSnapshotFullscreen(document.fullscreenElement === snapshotPreviewRef.current);
    }

    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  useEffect(() => {
    if (!canViewZones) return;
    const controller = new AbortController();
    setZonesError(false);
    void listAllZones({ partner_id: currentPartnerId }, controller.signal).then(zones => {
      if (controller.signal.aborted) return;
      const groups = new Map<number, ParkingZone[]>();
      for (const zone of zones) {
        const group = groups.get(zone.camera_id) ?? [];
        group.push(zone);
        groups.set(zone.camera_id, group);
      }
      setLinkedZones(groups);
    }).catch(() => {
      if (!controller.signal.aborted) setZonesError(true);
    });
    return () => controller.abort();
  }, [currentPartnerId, canViewZones]);

  const lastObservation = useMemo(() => {
    const times = new Map<number, number>();
    for (const [id, zones] of linkedZones ?? []) {
      for (const zone of zones) {
        const timestamp = Date.parse(zone.occupancy_updated_at ?? '');
        if (zone.is_active !== false && Number.isFinite(timestamp) && timestamp <= Date.now()) {
          times.set(id, Math.max(times.get(id) ?? 0, timestamp));
        }
      }
    }
    return times;
  }, [linkedZones]);

  const orderedCameras = useMemo(() => [...cameras].sort((a, b) => {
    if (sort === 'freshness') return (lastObservation.get(b.camera_id) ?? 0) - (lastObservation.get(a.camera_id) ?? 0);
    if (sort === 'zones') return (linkedZones?.get(b.camera_id)?.length ?? 0) - (linkedZones?.get(a.camera_id)?.length ?? 0);
    return (sort === 'name-desc' ? -1 : 1) * a.title.localeCompare(b.title, 'ru', { numeric: true });
  }), [cameras, sort, lastObservation, linkedZones]);

  function switchRegistry(mode: 'table' | 'map') {
    setRegistryMode(mode);
    if (mode === 'map') setMapOpened(true);
    writePreference('camera-view', mode);
  }

  useEffect(() => {
    let cancelled = false;

    async function loadSnapshot() {
      if (!selectedCamera) {
        setSnapshot({ loading: false });
        return;
      }

      if (!canViewCameraSnapshotMode(snapshotMode, {
        canViewStoredSnapshots,
        canViewLiveSnapshot
      })) {
        setSnapshot({
          loading: false,
          error: 'Недостаточно прав для просмотра снимков этой камеры.'
        });
        return;
      }

      const key = snapshotCacheKey(selectedCamera.camera_id, snapshotMode);
      const cached = snapshotCacheRef.current.get(key);
      if (cached) {
        setSnapshot({ loading: false, data: cached });
        return;
      }

      setSnapshot({ loading: true });
      try {
        const data = await fetchSnapshot(selectedCamera.camera_id, snapshotMode);
        if (!cancelled) {
          setSnapshot({ loading: false, data });
        }
      } catch (e: any) {
        if (!cancelled) {
          setSnapshot({ loading: false, error: String(e?.message || e) });
        }
      }
    }

    if (tab === 'Обзор') void loadSnapshot();
    return () => {
      cancelled = true;
    };
  }, [
    canViewLiveSnapshot,
    canViewStoredSnapshots,
    selectedCamera?.camera_id,
    snapshotMode,
    snapshotReloadKey,
    tab
  ]);

  useEffect(() => {
    if (!selectedCamera) {
      setEditor(null);
      setSaveState({ loading: false });
      return;
    }
    setEditor(cameraToEditor(selectedCamera));
    setSaveState({ loading: false });
  }, [selectedCamera?.camera_id]);

  function openLabeler(cam: Camera) {
    setLabelerReturnRoute('cameras');
    setCamera(String(cam.camera_id));
    loadCameraMeta(cam.camera_id);
    store.loadZones();
    setViewMode('labeler');
    navigate('labeler');
  }

  async function onDeleteCamera(cameraId: number) {
    setDeletingId(cameraId);
    try {
      await api.deleteCamera(cameraId);
      notifySuccess('Камера удалена.');
      await loadCameras();
    } catch (e: any) {
      setError(`Ошибка удаления камеры: ${String(e)}`);
    } finally {
      setDeletingId(null);
    }
  }

  async function onAddCamera(data: CreateCameraRequest) {
    try {
      setLoading(true);
      setError(undefined);
      const created = await api.createCamera(data);
      await loadCameras();
      setSelectedId(created.camera_id);
      notifySuccess('Камера создана.');
      setShowAddCamera(false);
    } catch (e: any) {
      setError(`Ошибка создания камеры: ${String(e)}`);
    } finally {
      setLoading(false);
    }
  }

  async function onSaveCamera() {
    if (!selectedCamera || !editor) return;

    const title = editor.title.trim();
    const source = editor.source.trim();
    const imageWidth = parseInt(editor.imageWidth, 10);
    const imageHeight = parseInt(editor.imageHeight, 10);
    const latitude = parseFloat(editor.latitude);
    const longitude = parseFloat(editor.longitude);

    if (!title || !source) {
      setSaveState({ loading: false, error: 'Название и источник камеры обязательны.' });
      return;
    }

    if (!Number.isFinite(imageWidth) || imageWidth < 1 || !Number.isFinite(imageHeight) || imageHeight < 1) {
      setSaveState({ loading: false, error: 'Размер изображения должен быть больше 0.' });
      return;
    }

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      setSaveState({ loading: false, error: 'Координаты камеры должны быть корректными числами.' });
      return;
    }

    let calibParsed: any = null;
    if (editor.calib.trim()) {
      try {
        calibParsed = JSON.parse(editor.calib);
      } catch {
        setSaveState({ loading: false, error: 'Ошибка парсинга JSON в calib.' });
        return;
      }
    }

    setSaveState({ loading: true });
    try {
      const updated = await api.updateCamera(selectedCamera.camera_id, {
        title,
        source,
        image_width: imageWidth,
        image_height: imageHeight,
        latitude,
        longitude,
        calib: calibParsed,
        is_active: editor.isActive
      });

      setCameras(prev =>
        prev.map(cam => cam.camera_id === updated.camera_id ? updated : cam)
      );
      setEditor(cameraToEditor(updated));
      setSaveState({ loading: false });
      notifySuccess('Настройки камеры сохранены.');
    } catch (e: any) {
      setSaveState({ loading: false, error: `Ошибка сохранения камеры: ${String(e)}` });
    }
  }

  function toggleSelectedCamera(cameraId: number, checked: boolean) {
    setSelectedCameraIds(prev => {
      const next = new Set(prev);
      if (checked) {
        next.add(cameraId);
      } else {
        next.delete(cameraId);
      }
      return next;
    });
  }

  async function onBulkSetCamerasActive(isActive: boolean) {
    if (!selectedCameraIds.size) return;

    setBulkLoading(true);
    setError(undefined);
    try {
      const ids = [...selectedCameraIds];
      const updated = await Promise.all(ids.map(cameraId => api.updateCamera(cameraId, { is_active: isActive })));
      setCameras(prev =>
        prev.map(camera => updated.find(item => item.camera_id === camera.camera_id) ?? camera)
      );
      setSelectedCameraIds(new Set());
      notifySuccess(`Камеры ${isActive ? 'активированы' : 'деактивированы'}.`);
    } catch (e: any) {
      setError(`Ошибка массового обновления камер: ${String(e?.message || e)}`);
    } finally {
      setBulkLoading(false);
    }
  }

  async function onBulkDeleteCameras() {
    if (!selectedCameraIds.size) return;

    const shouldDelete = await confirmAction({
      title: 'Удалить выбранные камеры?',
      message: `Будет удалено камер: ${selectedCameraIds.size}. Это действие нельзя отменить.`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    });
    if (!shouldDelete) return;

    setBulkLoading(true);
    setError(undefined);
    try {
      const ids = new Set(selectedCameraIds);
      await Promise.all([...ids].map(cameraId => api.deleteCamera(cameraId)));
      setCameras(prev => prev.filter(camera => !ids.has(camera.camera_id)));
      setSelectedCameraIds(new Set());
      notifySuccess('Выбранные камеры удалены.');
    } catch (e: any) {
      setError(`Ошибка массового удаления камер: ${String(e?.message || e)}`);
    } finally {
      setBulkLoading(false);
    }
  }

  async function toggleSnapshotFullscreen() {
    const container = snapshotPreviewRef.current;
    if (!container) return;

    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen();
        return;
      }
      await container.requestFullscreen();
    } catch (e: any) {
      setError(`Не удалось открыть кадр на весь экран: ${String(e?.message || e)}`);
    }
  }

  return (
    <>
      <div className="sidebar camera-admin-sidebar" data-mode={registryMode}>
        <div className="page-heading" style={{ alignItems: 'flex-start', marginBottom: 12 }}>
          <div>
            <h1 style={{ fontSize: 24, margin: 0 }}>Камеры</h1>
            <p style={{ marginTop: 4 }}>
              Рабочие камеры, привязка и поток распознавания
              {currentPartnerId !== undefined ? ` · организация #${currentPartnerId}` : ''}
            </p>
          </div>
          {canCreateCamera && <Button onClick={() => setShowAddCamera(true)}>+ Добавить</Button>}
        </div>

        <div className="camera-mode-controls" role="group" aria-label="Вид реестра">
          <Button type="button" variant={registryMode === 'table' ? 'primary' : 'outline'}
            aria-pressed={registryMode === 'table'} onClick={() => switchRegistry('table')}>Таблица</Button>
          <Button type="button" variant={registryMode === 'map' ? 'primary' : 'outline'}
            aria-pressed={registryMode === 'map'} onClick={() => switchRegistry('map')}>Карта и список</Button>
          <Select aria-label="Сортировка камер" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="name">По названию ↑</option>
            <option value="name-desc">По названию ↓</option>
            <option value="freshness">Сначала свежие данные</option>
            <option value="zones">Сначала больше зон</option>
          </Select>
        </div>

        <form
          className="filter-bar"
          style={{ marginBottom: 12 }}
          onSubmit={e => {
            e.preventDefault();
            loadCameras();
          }}
        >
          <Field label="Поиск">
            <Input
              value={filters.q}
              onChange={e => setFilters(prev => ({ ...prev, q: e.target.value }))}
              placeholder="Название камеры"
            />
          </Field>
          <Field label="Статус">
            <Select
              value={filters.isActive}
              onChange={e => setFilters(prev => ({ ...prev, isActive: e.target.value }))}
            >
              <option value="all">Все</option>
              <option value="active">Активные</option>
              <option value="inactive">Неактивные</option>
            </Select>
          </Field>
          <Button type="submit" variant="ghost" disabled={loading}>
            {loading ? 'Загрузка...' : 'Применить'}
          </Button>
          <label className="camera-coordinate-filter">
            <input type="checkbox" checked={withoutCoordinates} disabled={loading} onChange={event => {
              const next = event.target.checked;
              setWithoutCoordinates(next);
              void loadCameras(next);
            }} />
            Без координат
          </label>
        </form>

        {selectedCameraIds.size > 0 && <BulkActionBar
          selectedCount={selectedCameraIds.size}
          totalCount={cameras.length}
          busy={bulkLoading}
          canMutate={canEditCamera}
          canDelete={canDeleteCamera}
          onActivate={() => onBulkSetCamerasActive(true)}
          onDeactivate={() => onBulkSetCamerasActive(false)}
          onDelete={onBulkDeleteCameras}
        />}

        {error && <div className="notice error" style={{ marginBottom: 12 }}>{error}</div>}
        <div className="registry-panel camera-registry-panel">
          <div className="registry-table-scroll" tabIndex={0} role="region" aria-label="Реестр камер">
            <table className="registry-table camera-registry-table">
              <thead><tr>
                <th scope="col"><BulkSelectionCheckbox selectedCount={selectedCameraIds.size}
                  totalCount={visibleCameraIds.length} busy={bulkLoading} label="Выбрать все отфильтрованные камеры"
                  onToggleAll={checked => setSelectedCameraIds(checked ? new Set(visibleCameraIds) : new Set())} /></th>
                <th scope="col">Камера</th><th scope="col">Зоны</th><th scope="col">Статус</th><th scope="col">Данные зон</th>
              </tr></thead>
              <tbody>
                {orderedCameras.map(camera => {
                  const id = camera.camera_id;
                  const timestamp = lastObservation.get(id);
                  const inactive = camera.is_active === false;
                  const stale = timestamp !== undefined && Date.now() - timestamp > freshnessLimit(import.meta.env.VITE_ANALYTICS_STALE_MINUTES);
                  return <tr key={id} data-selected={id === selectedId || undefined} data-hover={id === hoverId || undefined}>
                    <td><input type="checkbox" checked={selectedCameraIds.has(id)}
                      onChange={event => toggleSelectedCamera(id, event.target.checked)} aria-label={'Выбрать камеру ' + id} /></td>
                    <th scope="row"><button type="button" className="camera-row-select"
                      aria-current={id === selectedId ? 'true' : undefined}
                      onMouseEnter={() => setHoverId(id)} onMouseLeave={() => setHoverId(undefined)}
                      onClick={() => void selectCamera(id)}>{camera.title}</button>
                      {!cameraHasCoordinates(camera) && <small className="camera-coordinate-hint">Без координат</small>}</th>
                    <td>{linkedZones ? linkedZones.get(id)?.length ?? 0 : '—'}</td>
                    <td><span className={'status-pill ' + (inactive ? 'status-neutral' : 'active')}>{inactive ? 'Отключена' : 'Включена'}</span></td>
                    <td>{timestamp === undefined ? '—' : <>{stale ? 'Устарели · ' : ''}{formatDate(new Date(timestamp).toISOString())}</>}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          {!loading && !error && !cameras.length && <div className="empty-state">Камеры не найдены.</div>}
        </div>

        {selectedCamera && (
          <div className="section-panel camera-detail-panel">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h2 style={{ margin: 0 }}>{selectedCamera.title}</h2>
                <div className="small">ID: {selectedCamera.camera_id}</div>
                {backToAnalytics && <a href={backToAnalytics}>← К аналитике</a>}
              </div>
              <span className={`status-pill ${selectedCamera.is_active === false ? 'paused' : 'active'}`}>
                {selectedCamera.is_active === false ? 'Неактивна' : 'Активна'}
              </span>
            </div>

            <div className="camera-mode-controls" role="group" aria-label="Разделы карточки камеры">
              {cameraTabs.filter(label => (label !== 'Парковочные зоны' || canViewZones)
                && (label !== 'Настройки' || canEditCamera || canDeleteCamera)
                && ((label !== 'Распознавания' && label !== 'Аналитика') || canViewAnalytics)).map(label => (
                <Button type="button" key={label} aria-pressed={tab === label}
                  variant={tab === label ? 'primary' : 'outline'} onClick={() => setTab(label)}>{label}</Button>
              ))}
            </div>
            <div className="camera-quick-links">
              {canViewZones && <Button type="button" variant="outline" onClick={() => openLabeler(selectedCamera)}>Открыть разметчик</Button>}
              {canViewAnalytics && <Button type="button" variant="ghost" onClick={() => setTab('Распознавания')}>Проверить распознавания</Button>}
            </div>
            {tab === 'Парковочные зоны' && (
              <div className="camera-linked-zones">
                {zonesError ? <div className="notice error">Не удалось загрузить связанные зоны.</div>
                  : !linkedZones ? <div role="status">Загрузка зон…</div>
                    : !(linkedZones.get(selectedCamera.camera_id)?.length) ? <div className="empty-state">Связанных зон нет.</div>
                      : <ul>{linkedZones.get(selectedCamera.camera_id)?.map(zone => (
                        <li key={zone.id}><a href={routeHref('zones', { zoneId: String(zone.id) })}>
                          Зона #{zone.id}
                        </a> · {zone.capacity} мест</li>
                      ))}</ul>}
              </div>
            )}
            {canViewAnalytics && (tab === 'Аналитика' || tab === 'Распознавания') && (
              <Suspense fallback={<div role="status">Загрузка раздела…</div>}>
                {tab === 'Аналитика'
                  ? <CameraAnalytics cameraId={String(selectedCamera.camera_id)} embedded />
                  : <CameraDetections key={selectedCamera.camera_id} cameraId={selectedCamera.camera_id} />}
              </Suspense>
            )}

            <div hidden={tab !== 'Обзор'}>
            <div className="details-grid" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 12 }}>
              <div className="detail-card">
                <div className="metric-label">Источник</div>
                <div className="detail-value" style={{ fontSize: 14, lineHeight: 1.4, wordBreak: 'break-word' }}>
                  {selectedCamera.source}
                </div>
              </div>
              <div className="detail-card">
                <div className="metric-label">Изображение</div>
                <div className="detail-value" style={{ fontSize: 14 }}>
                  {selectedCamera.image_width} x {selectedCamera.image_height}
                </div>
              </div>
            </div>

            <div className="small" style={{ marginTop: 10 }}>
              Координаты: {selectedCamera.latitude}, {selectedCamera.longitude}
            </div>
            <div className="small">
              Создано: {formatDate(selectedCamera.created_at)}
            </div>
            <div className="small">
              Обновлено: {formatDate(selectedCamera.updated_at)}
            </div>

            </div>
            {tab === 'Настройки' && canEditCamera && editor && (
              <div className="camera-settings-grid">
                <Field label="Название">
                  <Input
                    value={editor.title}
                    onChange={e => {
                      setSaveState(prev => ({ loading: false, error: undefined }));
                      setEditor(prev => prev ? ({ ...prev, title: e.target.value }) : prev);
                    }}
                    placeholder="Название камеры"
                  />
                </Field>
                <Field label="Источник">
                  <Input
                    value={editor.source}
                    onChange={e => {
                      setSaveState(prev => ({ loading: false, error: undefined }));
                      setEditor(prev => prev ? ({ ...prev, source: e.target.value }) : prev);
                    }}
                    placeholder="https://... или rtsp://..."
                  />
                </Field>
                <Field label="Ширина">
                  <Input
                    type="number"
                    min={1}
                    value={editor.imageWidth}
                    onChange={e => {
                      setSaveState(prev => ({ loading: false, error: undefined }));
                      setEditor(prev => prev ? ({ ...prev, imageWidth: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Высота">
                  <Input
                    type="number"
                    min={1}
                    value={editor.imageHeight}
                    onChange={e => {
                      setSaveState(prev => ({ loading: false, error: undefined }));
                      setEditor(prev => prev ? ({ ...prev, imageHeight: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Широта">
                  <Input
                    type="number"
                    step="any"
                    value={editor.latitude}
                    onChange={e => {
                      setSaveState(prev => ({ loading: false, error: undefined }));
                      setEditor(prev => prev ? ({ ...prev, latitude: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Долгота">
                  <Input
                    type="number"
                    step="any"
                    value={editor.longitude}
                    onChange={e => {
                      setSaveState(prev => ({ loading: false, error: undefined }));
                      setEditor(prev => prev ? ({ ...prev, longitude: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <details>
                  <summary>Расширенные настройки</summary>
                  <Field label="Калибровка (JSON)">
                  <Textarea
                    value={editor.calib}
                    onChange={e => {
                      setSaveState(prev => ({ loading: false, error: undefined }));
                      setEditor(prev => prev ? ({ ...prev, calib: e.target.value }) : prev);
                    }}
                    placeholder='{"image_width": 1920, ...}'
                    rows={7}
                    style={{ fontFamily: 'monospace', fontSize: '12px' }}
                  />
                  </Field>
                </details>
                <Field label="Статус">
                  <label className="camera-status-toggle">
                    <input
                      type="checkbox"
                      checked={editor.isActive}
                      onChange={e => {
                        setSaveState(prev => ({ loading: false, error: undefined }));
                        setEditor(prev => prev ? ({ ...prev, isActive: e.target.checked }) : prev);
                      }}
                    />
                    <span className="small">Камера активна</span>
                  </label>
                </Field>
              </div>
            )}

            {tab === 'Настройки' && saveState.error && <div className="notice error">{saveState.error}</div>}
            <div hidden={tab !== 'Обзор'}><div className="camera-preview" ref={snapshotPreviewRef}>
              <div className="camera-preview-header">
                <div>
                  <h3>{CAMERA_SNAPSHOT_MODE_CONTENT[snapshotMode].title}</h3>
                  <div className="small">{CAMERA_SNAPSHOT_MODE_CONTENT[snapshotMode].description}</div>
                </div>
                <div className="camera-preview-actions">
                  <CameraSnapshotModeSelector
                    value={snapshotMode}
                    canViewStoredSnapshots={canViewStoredSnapshots}
                    canViewLiveSnapshot={canViewLiveSnapshot}
                    onChange={setSnapshotMode}
                  />
                  {snapshot.data?.image_url && (
                    <Button
                      variant="ghost"
                      onClick={toggleSnapshotFullscreen}
                      title={isSnapshotFullscreen ? 'Выйти из полноэкранного режима' : 'Открыть кадр на весь экран'}
                    >
                      {isSnapshotFullscreen ? 'Свернуть' : 'На весь экран'}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    onClick={refreshCurrentSnapshot}
                  >
                    Обновить кадр
                  </Button>
                </div>
              </div>
              {snapshot.loading && <div className="empty-state">Загрузка кадра...</div>}
              {!snapshot.loading && snapshot.error && (
                <div className="notice warning">{snapshot.error}</div>
              )}
              {!snapshot.loading && !snapshot.error && snapshot.data?.captured_at && (
                <div className="small" style={{ marginBottom: 8 }}>
                  Захвачено: {formatDate(snapshot.data.captured_at)}
                </div>
              )}
              {!snapshot.loading && snapshot.data?.image_url && (
                <img
                  className="camera-preview-image"
                  src={snapshot.data.image_url}
                  alt={`Snapshot camera ${selectedCamera.camera_id}`}
                />
              )}
              {!snapshot.loading && !snapshot.error && !snapshot.data?.image_url && (
                <div className="empty-state">API не вернул изображение для этой камеры.</div>
              )}
            </div>

            </div>
            {tab === 'Настройки' && <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              {canEditCamera && <><Button onClick={onSaveCamera} disabled={saveState.loading || !editor || !hasEditorChanges}>
                {saveState.loading ? 'Сохранение...' : 'Сохранить настройки'}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setEditor(cameraToEditor(selectedCamera));
                  setSaveState({ loading: false });
                }}
                disabled={saveState.loading || !editor || !hasEditorChanges}
              >
                Сбросить
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setLabelerReturnRoute('cameras');
                  setCamera(String(selectedCamera.camera_id));
                  loadCameraMeta(selectedCamera.camera_id);
                  navigate('labeler');
                  window.setTimeout(() => {
                    store.setViewMode('cameraMapSelector');
                  }, 0);
                }}
              >
                Положение на карте
              </Button></>}
              {canDeleteCamera && <Button
                variant="danger"
                onClick={async () => {
                  const shouldDelete = await confirmAction({
                    title: 'Удалить камеру?',
                    message: `Камера "${selectedCamera.title}" будет удалена из системы.`,
                    confirmLabel: 'Удалить',
                    cancelLabel: 'Отмена',
                    tone: 'danger'
                  });
                  if (shouldDelete) {
                    await onDeleteCamera(selectedCamera.camera_id);
                  }
                }}
                disabled={deletingId === selectedCamera.camera_id}
              >
                {deletingId === selectedCamera.camera_id ? 'Удаление...' : 'Удалить'}
              </Button>}
            </div>}
          </div>
        )}

        {showAddCamera && (
          <AddCameraForm
            onSave={onAddCamera}
            onCancel={() => setShowAddCamera(false)}
            loading={loading}
            defaultPartnerId={currentPartnerId}
          />
        )}
      </div>

      {mapOpened && <div className="canvas camera-map-workspace" hidden={registryMode !== 'map'} ref={mapWorkspace}>
        <Button type="button" className="camera-map-fullscreen" variant="outline" onClick={async () => {
          try {
            if (document.fullscreenElement === mapWorkspace.current) await document.exitFullscreen();
            else await mapWorkspace.current?.requestFullscreen();
          } catch {
            useFeedbackStore.getState().warning('Полноэкранный режим карты недоступен.');
          }
        }}>На весь экран</Button>
        <YandexCamerasMap
          cameras={cameras}
          selectedId={selectedId}
          onSelect={selectCamera}
          onHover={setHoverId}
          onOpenLabeler={openLabeler}
        />
      </div>}
    </>
  );
}

function AddCameraForm({
  onSave,
  onCancel,
  loading,
  defaultPartnerId
}: {
  onSave: (data: CreateCameraRequest) => void;
  onCancel: () => void;
  loading: boolean;
  defaultPartnerId?: number;
}) {
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('');
  const [imageWidth, setImageWidth] = useState('1920');
  const [imageHeight, setImageHeight] = useState('1080');
  const [sizeLoading, setSizeLoading] = useState(false);
  const [sizeMessage, setSizeMessage] = useState('Размер будет определён автоматически.');
  const [latitude, setLatitude] = useState('59.9386');
  const [longitude, setLongitude] = useState('30.3141');
  const [calib, setCalib] = useState('');
  const [error, setError] = useState<string | undefined>();

  async function detectSourceSize(nextSource = source) {
    const trimmedSource = nextSource.trim();
    if (!trimmedSource) {
      setSizeMessage('Размер будет определён автоматически.');
      return;
    }

    setSizeLoading(true);
    setSizeMessage('Определяем размер источника...');
    try {
      const size = await detectMediaSize(trimmedSource);
      setImageWidth(String(size.width));
      setImageHeight(String(size.height));
      setSizeMessage(`Определено автоматически: ${size.width} x ${size.height}.`);
    } catch {
      setImageWidth('1920');
      setImageHeight('1080');
      setSizeMessage('Не удалось прочитать размер в браузере. Используем 1920 x 1080.');
    } finally {
      setSizeLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      detectSourceSize(source);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [source]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    let calibParsed: any = null;
    if (calib.trim()) {
      try {
        calibParsed = JSON.parse(calib);
      } catch {
        setError('Ошибка парсинга JSON в calib.');
        return;
      }
    }
    if (!Number.isFinite(parseInt(imageWidth, 10)) || !Number.isFinite(parseInt(imageHeight, 10))) {
      await detectSourceSize(source);
    }
    onSave({
      title: title.trim(),
      source: source.trim(),
      image_width: parseInt(imageWidth, 10),
      image_height: parseInt(imageHeight, 10),
      latitude: parseFloat(latitude),
      longitude: parseFloat(longitude),
      calib: calibParsed,
      partner_id: defaultPartnerId
    });
  }

  return (
    <div className="section-panel" style={{ marginTop: 12 }}>
      <h4 style={{ marginTop: 0 }}>Добавить камеру</h4>
      <form onSubmit={handleSubmit}>
        {error && <div className="notice error" style={{ marginBottom: 12 }}>{error}</div>}
        <Field label="Title *">
          <Input
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="Название камеры"
            required
          />
        </Field>
        <Field label="Source (видеопоток) *">
          <Input
            value={source}
            onChange={e => {
              setSource(e.target.value);
              setError(undefined);
            }}
            onBlur={() => detectSourceSize(source)}
            placeholder="https://... или rtsp://..."
            required
          />
        </Field>
        <div className="auto-size-panel">
          <div>
            <div className="metric-label">Размер изображения</div>
            <div className="detail-value">{imageWidth} x {imageHeight}</div>
            <div className="small">{sizeMessage}</div>
          </div>
          <Button type="button" variant="ghost" onClick={() => detectSourceSize()} disabled={!source.trim() || sizeLoading}>
            {sizeLoading ? 'Определяем...' : 'Определить заново'}
          </Button>
        </div>
        <Field label="Latitude *">
          <Input
            type="number"
            step="any"
            value={latitude}
            onChange={e => setLatitude(e.target.value)}
            required
          />
        </Field>
        <Field label="Longitude *">
          <Input
            type="number"
            step="any"
            value={longitude}
            onChange={e => setLongitude(e.target.value)}
            required
          />
        </Field>
        <Field label="Calib (JSON, опционально)">
          <textarea
            className="input"
            value={calib}
            onChange={e => setCalib(e.target.value)}
            placeholder='{"image_width": 1920, ...}'
            rows={4}
            style={{ fontFamily: 'monospace', fontSize: '12px' }}
          />
        </Field>
        <div className="row" style={{ marginTop: 12, gap: 8 }}>
          <Button type="submit" disabled={loading || !title.trim() || !source.trim()}>
            {loading ? 'Создание...' : 'Создать'}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Отмена</Button>
        </div>
      </form>
    </div>
  );
}
