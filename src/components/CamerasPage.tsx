import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/store/useStore';
import { api, Camera, CameraSnapshot, CreateCameraRequest } from '@/api/client';
import { Button, Field, Input, Select, StatusPill } from './UiKit';
import { BulkActionBar, BulkSelectionCheckbox } from './BulkActionBar';
import { routeHref, routeQuery } from '@/router/routes';
import { analyticsReturnHref } from '@/router/analyticsViewState';
import { cameraHasCoordinates, freshnessLimit, overviewOccupancy } from '@/dashboard/overview';
import { listAllZones } from '@/api/zones';
import { readPreference, writePreference } from '@/preferences/localPreferences';
import type { ParkingZone } from '@/types';
import '@/styles/registry.css';
import '@/styles/cameras.css';
import { confirmPendingChanges, setConfirmedHash, usePendingChanges } from '@/router/pendingChanges';
import { PartnerNamesContext, useShellPageInfo } from '@/layout/shellPageInfo';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useSessionStore } from '@/auth/sessionStore';
import { fitYandexMap, yandexPoint, type YandexPoint } from '@/maps/yandex';
import { useYandexMap } from '@/maps/useYandexMap';
import { type CameraSnapshotMode } from '@/api/cameras';
import { fetchCachedCameraSnapshot, invalidateCameraSnapshot } from '@/api/cameraSnapshotCache';
import { useRegistryPreference, useRegistryScrollPosition } from './AdminRegistry';
import CalibrationEditor from './CalibrationEditor';
import { UiIcon } from './UiIcon';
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

function CameraLocationPreview({ camera }: { camera: Camera }) {
  const host = useRef<HTMLDivElement>(null);
  const point = yandexPoint(camera.latitude, camera.longitude);
  const { map, ymaps, loading, error } = useYandexMap(host, { center: point, zoom: 16, controls: [] });
  useEffect(() => {
    if (!map || !ymaps) return;
    map.behaviors.disable(['scrollZoom', 'drag', 'dblClickZoom', 'multiTouch']);
    const marker = new ymaps.Placemark(yandexPoint(camera.latitude, camera.longitude), {}, {
      preset: 'islands#circleDotIcon', iconColor: '#126342'
    });
    map.geoObjects.add(marker);
    const observer = new ResizeObserver(() => map.container.fitToViewport());
    if (host.current) observer.observe(host.current);
    return () => { observer.disconnect(); map.geoObjects.remove(marker); };
  }, [map, ymaps, camera.latitude, camera.longitude]);
  return <div className="camera-location-preview">
    <div ref={host} className="camera-location-map" role="img" aria-label="Расположение камеры на карте" aria-hidden={!map} />
    {!map && <div className="camera-location-empty" role="status">
      <UiIcon name="video" />
      <strong>{loading ? 'Загрузка карты…' : 'Карта недоступна'}</strong>
      {!loading && error && <small>Координаты камеры доступны ниже.</small>}
    </div>}
  </div>;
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
      {loading && <div className="map-status-overlay" role="status">Загрузка Яндекс.Карт…</div>}
      {error && <div className="map-status-overlay error" role="alert">{error}</div>}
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
  const { setViewMode, setCamera, loadCameraMeta, loadZones, cameraId, setLabelerReturnRoute } = useStore(useShallow(state => ({
    setViewMode: state.setViewMode, setCamera: state.setCamera, loadCameraMeta: state.loadCameraMeta,
    loadZones: state.loadZones, cameraId: state.cameraId, setLabelerReturnRoute: state.setLabelerReturnRoute
  })));
  const notifySuccess = useFeedbackStore(state => state.success);
  const confirmAction = useFeedbackStore(state => state.confirm);
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const canViewStoredSnapshots = useSessionStore(state => state.hasPermission('analytics.view'));
  const canViewLiveSnapshot = useSessionStore(state => state.hasPermission('admin.monitoring.view'));
  const canCreateCamera = useSessionStore(state => state.hasPermission('cameras.create'));
  const canEditCamera = useSessionStore(state => state.hasPermission('cameras.update'));
  const canDeleteCamera = useSessionStore(state => state.hasPermission('cameras.delete'));
  const query = routeQuery();
  const registryKey = 'cameras.' + [query.get('cameraId') ?? '', query.get('status') ?? '', query.get('attention') ?? ''].join(':');
  const backToAnalytics = analyticsReturnHref(query.get('fromAnalytics'));
  const requestedCamera = useRef(Number(query.get('cameraId')) || undefined);
  const hasDetailQuery = query.has('cameraId');
  const [withoutCoordinates, setWithoutCoordinates] = useRegistryPreference(registryKey, 'noCoordinates', query.get('attention') === 'coordinates');
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [selectedId, setSelectedId] = useState<number | undefined>();
  const [detailOpen, setDetailOpen] = useState(Boolean(requestedCamera.current));
  const [hoverId, setHoverId] = useState<number | undefined>();
  const [linkedZones, setLinkedZones] = useState<Map<number, ParkingZone[]>>();
  const [zonesError, setZonesError] = useState(false);
  const [registryMode, setRegistryMode] = useState<'table' | 'map'>(() => readPreference('camera-view') === 'map' ? 'map' : 'table');
  const [mapOpened, setMapOpened] = useState(registryMode === 'map');
  const [tab, setTab] = useState<(typeof cameraTabs)[number]>(query.get('tab') === 'settings' ? 'Настройки' : 'Обзор');
  const [sort, setSort] = useRegistryPreference<string>(registryKey, 'sort', 'name');
  const [page, setPage] = useRegistryPreference<number>(registryKey, 'page', 0);
  const [size, setSize] = useRegistryPreference<number>(registryKey, 'size', 25);
  const [hidden, setHidden] = useRegistryPreference<string[]>(registryKey, 'columns', []);
  const { initialOffset, saveOffset } = useRegistryScrollPosition(registryKey);
  const [storedSelection, setStoredSelection] = useRegistryPreference<number>(registryKey, 'selectedCamera', 0);
  const tableViewport = useRef<HTMLDivElement>(null);
  const cameraDetail = useRef<HTMLDivElement>(null);
  const restoredScroll = useRef(false);
  const mapWorkspace = useRef<HTMLDivElement>(null);
  const canViewZones = useSessionStore(state => state.hasPermission('zones.view'));
  const canViewAnalytics = useSessionStore(state => state.hasPermission('analytics.view') || state.hasPermission('admin.analytics.view'));
  const [showAddCamera, setShowAddCamera] = useState(canCreateCamera && query.get('create') === '1');
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [selectedCameraIds, setSelectedCameraIds] = useState<Set<number>>(() => new Set());
  const [search, setSearch] = useRegistryPreference<string>(registryKey, 'search', '');
  const [isActive, setIsActive] = useRegistryPreference<string>(registryKey, 'status', query.get('status') === 'inactive' ? 'inactive' : query.get('status') === 'active' ? 'active' : 'all');
  const filters = { q: search, isActive };
  const snapshotPreviewRef = useRef<HTMLDivElement | null>(null);
  const [snapshot, setSnapshot] = useState<SnapshotState>({ loading: false });
  const [snapshotReloadKey, setSnapshotReloadKey] = useState(0);
  const [snapshotMode, setSnapshotMode] = useState<CameraSnapshotMode>(
    () => defaultCameraSnapshotMode({ canViewStoredSnapshots, canViewLiveSnapshot })
  );
  const [isSnapshotFullscreen, setIsSnapshotFullscreen] = useState(false);
  const [editor, setEditor] = useState<CameraEditorState | null>(null);
  const [saveState, setSaveState] = useState<CameraSaveState>({ loading: false });
  const cameraReads = useRef<AbortController>();
  const partnerNames = useContext(PartnerNamesContext);

  const selectedCamera = useMemo(
    () => cameras.find(cam => cam.camera_id === selectedId),
    [cameras, selectedId]
  );
  const showDetail = detailOpen && !!selectedCamera;
  const selectedZones = selectedId !== undefined ? linkedZones?.get(selectedId) : undefined;
  const selectedCapacity = linkedZones && !zonesError
    ? (selectedZones ?? []).reduce((total, zone) => total + (Number.isFinite(zone.capacity) ? zone.capacity : 0), 0)
    : undefined;
  const selectedOccupancy = overviewOccupancy(selectedZones ?? [], Date.now(), freshnessLimit(import.meta.env.VITE_ANALYTICS_STALE_MINUTES));
  const snapshotTime = Date.parse(snapshot.data?.captured_at ?? '');
  const snapshotAge = Number.isFinite(snapshotTime) && snapshotTime <= Date.now()
    ? Math.floor((Date.now() - snapshotTime) / 60_000) : undefined;
  const registryColumns = ['Статус', 'Данные зон', 'Зоны', 'Организация'];
  const visibleCameraIds = useMemo(
    () => cameras.map(cam => cam.camera_id),
    [cameras]
  );
  const hasEditorChanges = useMemo(() => {
    if (!selectedCamera || !editor) return false;
    return JSON.stringify(normalizeEditor(editor)) !== JSON.stringify(normalizeEditor(cameraToEditor(selectedCamera)));
  }, [selectedCamera, editor]);
  usePendingChanges(hasEditorChanges);
  const selectCamera = useCallback(async (id: number) => {
    if (!await confirmPendingChanges()) return false;
    setSelectedId(id);
    setStoredSelection(id);
    return true;
  }, [setStoredSelection]);

  function revealCameraDetail() {
    requestAnimationFrame(() => {
      cameraDetail.current?.scrollIntoView({ block: 'start' });
      cameraDetail.current?.focus({ preventScroll: true });
    });
  }

  async function openCameraRow(id: number) {
    if (!await selectCamera(id)) return;
    if (registryMode === 'table') {
      setTab('Обзор');
      setDetailOpen(true);
      revealCameraDetail();
    }
  }

  const closeCameraDetail = useCallback(async () => {
    if (!await confirmPendingChanges()) return;
    if (selectedCamera) setEditor(cameraToEditor(selectedCamera));
    setSaveState({ loading: false });
    setDetailOpen(false);
    setTab('Обзор');
    if (hasDetailQuery) {
      setConfirmedHash(routeHref('cameras'));
      return;
    }
    requestAnimationFrame(() => {
      const row = tableViewport.current?.querySelector<HTMLButtonElement>(`[data-camera-id="${selectedId}"]`);
      (row ?? tableViewport.current)?.focus();
    });
  }, [selectedCamera, selectedId, hasDetailQuery]);
  useShellPageInfo({ detail: showDetail ? selectedCamera?.title : undefined, count: loading || error || showDetail ? undefined : cameras.length,
    onBack: showDetail ? closeCameraDetail : undefined });

  useEffect(() => {
    const access = { canViewStoredSnapshots, canViewLiveSnapshot };
    if (!canViewCameraSnapshotMode(snapshotMode, access)) {
      setSnapshotMode(defaultCameraSnapshotMode(access));
    }
  }, [canViewLiveSnapshot, canViewStoredSnapshots, snapshotMode]);

  function refreshCurrentSnapshot() {
    if (selectedCamera) invalidateCameraSnapshot(selectedCamera.camera_id, snapshotMode);
    setSnapshotReloadKey(key => key + 1);
  }

  async function loadCameras(coordinatesFilter = withoutCoordinates) {
    cameraReads.current?.abort();
    const controller = new AbortController();
    cameraReads.current = controller;
    setLoading(true);
    setError(undefined);
    try {
      const preferred = requestedCamera.current;
      const loaded = await api.listCameras({
        q: preferred ? undefined : filters.q || undefined,
        is_active: preferred || filters.isActive === 'all' ? undefined : filters.isActive === 'active',
        partner_id: currentPartnerId
      }, controller.signal);
      if (controller.signal.aborted) return;
      const list = coordinatesFilter && !preferred ? loaded.filter(camera => !cameraHasCoordinates(camera)) : loaded;
      requestedCamera.current = undefined;
      setCameras(list);
      if (preferred && !list.some(cam => cam.camera_id === preferred)) {
        setDetailOpen(false);
        setError('Камера недоступна в выбранной организации или не найдена.');
      }
      setSelectedId(current => {
        if (preferred && list.some(cam => cam.camera_id === preferred)) return preferred;
        if (current && list.some(cam => cam.camera_id === current)) return current;
        if (storedSelection && list.some(cam => cam.camera_id === storedSelection)) return storedSelection;
        const storedCameraId = cameraId ? parseInt(cameraId, 10) : undefined;
        if (storedCameraId && list.some(cam => cam.camera_id === storedCameraId)) return storedCameraId;
        return list[0]?.camera_id;
      });
    } catch (e: any) {
      if (!controller.signal.aborted) setError(String(e));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void loadCameras();
    return () => cameraReads.current?.abort();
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
  const pageSize = [25, 50, 100].includes(size) ? size : 25;
  const lastPage = Math.max(0, Math.ceil(orderedCameras.length / pageSize) - 1);
  const currentPage = Math.min(Math.max(0, page), lastPage);
  const tableRows = orderedCameras.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const canSelect = canEditCamera || canDeleteCamera;
  function goPage(value: number) { setPage(value); if (tableViewport.current) tableViewport.current.scrollTop = 0; saveOffset(0); }
  useEffect(() => {
    if (!selectedId) return;
    const index = orderedCameras.findIndex(camera => camera.camera_id === selectedId);
    if (index >= 0) setPage(Math.floor(index / pageSize));
  }, [selectedId]);
  useEffect(() => {
    if (loading || !cameras.length || restoredScroll.current || !tableViewport.current) return;
    tableViewport.current.scrollTop = initialOffset;
    restoredScroll.current = true;
  }, [loading, cameras.length, initialOffset]);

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

      setSnapshot({ loading: true });
      try {
        const data = await fetchCachedCameraSnapshot(selectedCamera.camera_id, snapshotMode);
        if (!cancelled) {
          setSnapshot({ loading: false, data });
        }
      } catch (e: any) {
        if (!cancelled) {
          setSnapshot({ loading: false, error: String(e?.message || e) });
        }
      }
    }

    if (showDetail && tab === 'Обзор') void loadSnapshot();
    return () => {
      cancelled = true;
    };
  }, [
    canViewLiveSnapshot,
    canViewStoredSnapshots,
    selectedCamera?.camera_id,
    snapshotMode,
    snapshotReloadKey,
    tab,
    showDetail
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

  async function openLabeler(cam: Camera) {
    if (!await confirmPendingChanges()) return;
    setLabelerReturnRoute('cameras');
    setCamera(String(cam.camera_id));
    loadCameraMeta(cam.camera_id);
    void loadZones();
    setViewMode('labeler');
    setConfirmedHash(routeHref('labeler'));
  }

  async function changeTab(next: (typeof cameraTabs)[number]) {
    if (next === tab || !await confirmPendingChanges()) return;
    if (tab === 'Настройки' && selectedCamera) {
      setEditor(cameraToEditor(selectedCamera)); setSaveState({ loading: false });
    }
    setTab(next);
    if (next === 'Аналитика' || next === 'Распознавания') revealCameraDetail();
  }

  async function onDeleteCamera(cameraId: number) {
    setDeletingId(cameraId);
    try {
      await api.deleteCamera(cameraId);
      notifySuccess('Камера удалена.');
      await loadCameras();
      setDetailOpen(false);
      setTab('Обзор');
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
      setTab('Обзор');
      setDetailOpen(true);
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
        <div className="page-stack camera-directory" hidden={showDetail}>
        <div className="page-heading">
          <div>
            <h1>Камеры</h1>
            <p>
              {loading && !cameras.length ? 'Загрузка реестра…' : `Всего: ${cameras.length} · С координатами: ${cameras.filter(cameraHasCoordinates).length}`}
              {currentPartnerId !== undefined && partnerNames.has(currentPartnerId) ? ` · ${partnerNames.get(currentPartnerId)}` : ''}
            </p>
          </div>
          {canCreateCamera && <Button onClick={() => setShowAddCamera(true)}><UiIcon name="plus" /> Добавить камеру</Button>}
        </div>

        {showAddCamera && <AddCameraForm
          onSave={onAddCamera}
          onCancel={() => setShowAddCamera(false)}
          loading={loading}
          defaultPartnerId={currentPartnerId}
        />}

        <div className="analytics-section-tabs camera-mode-controls" role="group" aria-label="Вид реестра">
          <Button type="button" variant={registryMode === 'table' ? 'primary' : 'outline'}
            aria-pressed={registryMode === 'table'} onClick={() => switchRegistry('table')}>Таблица</Button>
          <Button type="button" variant={registryMode === 'map' ? 'primary' : 'outline'}
            aria-pressed={registryMode === 'map'} onClick={() => switchRegistry('map')}>Карта и список</Button>
        </div>

        <form
          className="registry-toolbar camera-filter-bar"
          onSubmit={async e => {
            e.preventDefault();
            if (!await confirmPendingChanges()) return;
            goPage(0);
            void loadCameras();
          }}
        >
          <label className="registry-search"><UiIcon name="search" />
            <Input
              value={filters.q}
              aria-label="Поиск камер" onChange={e => setSearch(e.target.value)}
              placeholder="Найти камеру"
            />
          </label>
            <Select
              value={filters.isActive}
              aria-label="Статус камер" onChange={e => setIsActive(e.target.value)}
            >
              <option value="all">Все статусы</option>
              <option value="active">Активные</option>
              <option value="inactive">Неактивные</option>
            </Select>
          <Button type="submit" variant="ghost" disabled={loading}>
            {loading ? 'Загрузка...' : 'Применить'}
          </Button>
          <label className="camera-coordinate-filter">
            <input type="checkbox" checked={withoutCoordinates} disabled={loading} onChange={async event => {
              const next = event.target.checked;
              if (!await confirmPendingChanges()) return;
              setWithoutCoordinates(next);
              goPage(0);
              void loadCameras(next);
            }} />
            Без координат
          </label>
          <div className="camera-table-options">
            <details className="zone-columns" onKeyDown={event => {
              if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); }
            }}><summary className="button outline"><UiIcon name="columns" /> Колонки</summary>
              <div className="zone-column-menu">{registryColumns.map(column => <label key={column}><input type="checkbox" checked={!hidden.includes(column)}
                onChange={() => setHidden(previous => previous.includes(column) ? previous.filter(value => value !== column) : [...previous, column])} /> {column}</label>)}</div>
            </details>
            <Select aria-label="Сортировка камер" value={sort} onChange={event => { setSort(event.target.value); goPage(0); }}>
              <option value="name">По названию ↑</option>
              <option value="name-desc">По названию ↓</option>
              <option value="freshness">Сначала свежие данные</option>
              <option value="zones">Сначала больше зон</option>
            </Select>
          </div>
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

        {error && <div className="notice error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
        <div className="camera-registry-layout" data-mode={registryMode}>
        {mapOpened && <div className="canvas camera-map-workspace" hidden={registryMode !== 'map'} ref={mapWorkspace}>
          <Button type="button" className="camera-map-fullscreen" variant="outline" onClick={async () => {
            try {
              if (document.fullscreenElement === mapWorkspace.current) await document.exitFullscreen();
              else await mapWorkspace.current?.requestFullscreen();
            } catch {
              useFeedbackStore.getState().warning('Полноэкранный режим карты недоступен.');
            }
          }}>На весь экран</Button>
          <YandexCamerasMap cameras={cameras} selectedId={selectedId} onSelect={selectCamera}
            onHover={setHoverId} onOpenLabeler={openLabeler} />
        </div>}
        <div className="registry-panel camera-registry-panel">
          {registryMode === 'map' && <div className="camera-map-list-heading"><h2>Камеры</h2><span className="status-pill status-neutral">{cameras.length}</span></div>}
          <div className="registry-table-scroll" ref={tableViewport} tabIndex={0} role="region" aria-label="Реестр камер"
            onScroll={event => { if (restoredScroll.current) saveOffset(event.currentTarget.scrollTop); }}>
            {registryMode === 'table' ? <table className="registry-table camera-registry-table">
              <thead><tr>
                {canSelect && <th scope="col"><BulkSelectionCheckbox selectedCount={selectedCameraIds.size}
                  totalCount={visibleCameraIds.length} busy={bulkLoading} label="Выбрать все отфильтрованные камеры"
                  onToggleAll={checked => setSelectedCameraIds(checked ? new Set(visibleCameraIds) : new Set())} /></th>}
                <th scope="col">Камера</th>{registryColumns.filter(column => !hidden.includes(column)).map(column => <th key={column} scope="col">{column}</th>)}
              </tr></thead>
              <tbody>
                {tableRows.map(camera => {
                  const id = camera.camera_id;
                  const timestamp = lastObservation.get(id);
                  const inactive = camera.is_active === false;
                  const stale = timestamp !== undefined && Date.now() - timestamp > freshnessLimit(import.meta.env.VITE_ANALYTICS_STALE_MINUTES);
                  return <tr key={id} data-selected={selectedCameraIds.has(id) || undefined} data-hover={id === hoverId || undefined}>
                    {canSelect && <td><input type="checkbox" checked={selectedCameraIds.has(id)}
                      onChange={event => toggleSelectedCamera(id, event.target.checked)} aria-label={'Выбрать камеру ' + id} /></td>}
                    <th scope="row"><button type="button" className="camera-row-select"
                      data-camera-id={id}
                      onMouseEnter={() => setHoverId(id)} onMouseLeave={() => setHoverId(undefined)}
                      onClick={() => void openCameraRow(id)}>{camera.title}</button>
                      {!cameraHasCoordinates(camera) && <small className="camera-coordinate-hint">Без координат</small>}</th>
                    {!hidden.includes('Статус') && <td><StatusPill tone={inactive ? 'neutral' : stale ? 'warning' : 'success'}>{inactive ? 'Отключена' : stale ? 'Данные устарели' : 'Включена'}</StatusPill></td>}
                    {!hidden.includes('Данные зон') && <td>{timestamp === undefined ? '—' : formatDate(new Date(timestamp).toISOString())}</td>}
                    {!hidden.includes('Зоны') && <td>{linkedZones ? linkedZones.get(id)?.length ?? 0 : '—'}</td>}
                    {!hidden.includes('Организация') && <td>{camera.partner_id != null ? partnerNames.get(camera.partner_id) ?? `#${camera.partner_id}` : '—'}</td>}
                  </tr>;
                })}
              </tbody>
            </table> : <div className="camera-map-list">
              {canSelect && cameras.length > 0 && <label className="camera-map-select-all"><BulkSelectionCheckbox selectedCount={selectedCameraIds.size}
                totalCount={visibleCameraIds.length} busy={bulkLoading} label="Выбрать все отфильтрованные камеры"
                onToggleAll={checked => setSelectedCameraIds(checked ? new Set(visibleCameraIds) : new Set())} /> Выбрать все</label>}
              {tableRows.map(camera => {
                const id = camera.camera_id;
                return <div key={id} className="camera-map-list-item" data-selected={id === selectedId ? 'true' : undefined}
                  data-hover={id === hoverId ? 'true' : undefined}>
                  {canSelect && <input type="checkbox" checked={selectedCameraIds.has(id)} aria-label={'Выбрать камеру ' + id}
                    onChange={event => toggleSelectedCamera(id, event.target.checked)} />}
                  <button type="button" className="camera-row-select camera-map-list-select" data-camera-id={id} aria-pressed={id === selectedId}
                    onMouseEnter={() => setHoverId(id)} onMouseLeave={() => setHoverId(undefined)} onClick={() => void openCameraRow(id)}>
                    <strong>{camera.title}</strong>
                    <span className="small">{linkedZones ? 'Зон: ' + (linkedZones.get(id)?.length ?? 0) : 'Зоны: —'}{!cameraHasCoordinates(camera) ? ' · Без координат' : ''}</span>
                  </button>
                  <StatusPill tone={camera.is_active === false ? 'neutral' : 'success'}>{camera.is_active === false ? 'Откл.' : 'Вкл.'}</StatusPill>
                </div>;
              })}
            </div>}
          </div>
          {!loading && !error && !cameras.length && <div className="empty-state">Камеры не найдены.</div>}
          <div className="registry-footer"><span>{cameras.length ? currentPage * pageSize + 1 : 0}–{Math.min((currentPage + 1) * pageSize, cameras.length)} из {cameras.length}</span>
            <div className="registry-pagination"><Select aria-label="Камер на странице" value={pageSize} onChange={event => { setSize(Number(event.target.value)); goPage(0); }}>
              {[25, 50, 100].map(value => <option key={value} value={value}>{value}</option>)}</Select>
              <Button variant="ghost" aria-label="Предыдущая страница" disabled={currentPage === 0} onClick={() => goPage(currentPage - 1)}><UiIcon name="chevron-left" /></Button>
              <Button variant="ghost" aria-label="Следующая страница" disabled={currentPage === lastPage} onClick={() => goPage(currentPage + 1)}><UiIcon name="chevron-right" /></Button></div>
          </div>
          {registryMode === 'map' && selectedCamera && <div className="camera-map-open">
            <Button onClick={() => { setTab('Обзор'); setDetailOpen(true); revealCameraDetail(); }}>Открыть карточку камеры <UiIcon name="arrow-up-right" /></Button>
          </div>}
        </div>
        </div>
        </div>

        {showDetail && selectedCamera && (
          <div className="page-stack camera-detail-panel" ref={cameraDetail} tabIndex={-1} role="region" aria-label={`Карточка камеры ${selectedCamera.title}`}>
            <div className="page-heading camera-detail-heading">
              <div>
                <Button type="button" variant="ghost" className="camera-back-to-registry" onClick={() => void closeCameraDetail()}><UiIcon name="chevron-left" /> К списку камер</Button>
                <h1>{selectedCamera.title}</h1>
                <p>ID: {selectedCamera.camera_id}{selectedCamera.partner_id != null && partnerNames.has(selectedCamera.partner_id) ? ` · ${partnerNames.get(selectedCamera.partner_id)}` : ''}</p>
                {backToAnalytics && <a href={backToAnalytics}>← К аналитике</a>}
              </div>
              <div className="camera-quick-links">
                {canEditCamera && tab !== 'Настройки' && <Button type="button" variant="outline" onClick={() => void changeTab('Настройки')}>Редактировать камеру</Button>}
                {canViewAnalytics && <Button type="button" variant="outline" onClick={() => void changeTab('Распознавания')}>Проверить распознавания</Button>}
                {canViewZones && <Button type="button" variant="primary" onClick={() => openLabeler(selectedCamera)}>Открыть разметчик</Button>}
              </div>
            </div>

            <div className="analytics-section-tabs camera-mode-controls" role="group" aria-label="Разделы карточки камеры">
              {cameraTabs.filter(label => (label !== 'Парковочные зоны' || canViewZones)
                && (label !== 'Настройки' || canEditCamera || canDeleteCamera)
                && ((label !== 'Распознавания' && label !== 'Аналитика') || canViewAnalytics)).map(label => (
                <Button type="button" key={label} aria-pressed={tab === label}
                  variant={tab === label ? 'primary' : 'outline'} onClick={() => void changeTab(label)}>{label}</Button>
              ))}
            </div>
            {tab === 'Парковочные зоны' && (
              <div className="section-panel camera-linked-zones">
                <h2>Связанные парковочные зоны</h2>
                {zonesError ? <div className="notice error" role="alert">Не удалось загрузить связанные зоны.</div>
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

            {tab === 'Настройки' && canEditCamera && editor && (
              <div className="section-panel camera-settings-grid">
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
                <details>
                  <summary>Расширенные настройки</summary>
                  <CalibrationEditor value={editor.calib} onChange={calib => { setSaveState({ loading: false }); setEditor(prev => prev ? { ...prev, calib } : prev); }} />
                </details>
              </div>
            )}

            {tab === 'Настройки' && saveState.error && <div className="notice error" role="alert">{saveState.error}</div>}
            <div hidden={tab !== 'Обзор'} className="camera-overview">
              <div className="metric-grid camera-detail-metrics">
                <div className="metric-card">
                  <div className="metric-label">Состояние</div>
                  <strong className="camera-state-value">{selectedCamera.is_active === false ? 'Отключена' : 'Включена'}</strong>
                  <div className="small">Обновлена {formatDate(selectedCamera.updated_at)}</div>
                </div>
                {canViewZones && <>
                  <div className="metric-card">
                    <div className="metric-label">Связанные зоны</div>
                    <strong className="metric-value">{linkedZones && !zonesError ? selectedZones?.length ?? 0 : '—'}</strong>
                    <div className="dashboard-kpi-detail">{linkedZones && !zonesError ? (selectedZones ?? []).filter(zone => zone.is_active !== false).length + ' активных' : 'Данные недоступны'}</div>
                  </div>
                  <div className="metric-card">
                    <div className="metric-label">Мест в зонах</div>
                    <strong className="metric-value">{selectedCapacity ?? '—'}</strong>
                    <div className="dashboard-kpi-detail">{selectedOccupancy.observedZones ? selectedOccupancy.free + ' свободно по свежим данным' : 'Нет свежих наблюдений'}</div>
                  </div>
                </>}
                <div className="metric-card">
                  <div className="metric-label">Свежесть кадра</div>
                  <strong className="metric-value">{snapshotAge === undefined ? '—' : snapshotAge < 60 ? snapshotAge + ' мин' : Math.floor(snapshotAge / 60) + ' ч'}</strong>
                  <div className="small">{snapshot.loading ? 'Загрузка кадра…' : snapshot.data?.captured_at ? formatDate(snapshot.data.captured_at) : 'Нет времени съёмки'}</div>
                </div>
              </div>
              <div className="camera-overview-grid">
              <div className="camera-preview" ref={snapshotPreviewRef}>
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
                    presentation="icons"
                  />
                  {snapshot.data?.image_url && (
                    <Button
                      variant="ghost"
                      className="icon-button"
                      onClick={toggleSnapshotFullscreen}
                      title={isSnapshotFullscreen ? 'Выйти из полноэкранного режима' : 'Открыть кадр на весь экран'}
                      aria-label={isSnapshotFullscreen ? 'Выйти из полноэкранного режима' : 'Открыть кадр на весь экран'}
                    >
                      <UiIcon name={isSnapshotFullscreen ? 'x' : 'arrow-up-right'} />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    className="icon-button"
                    onClick={refreshCurrentSnapshot}
                    title="Обновить кадр"
                    aria-label="Обновить кадр"
                  >
                    <UiIcon name="refresh" />
                  </Button>
                </div>
              </div>
              {snapshot.loading && <div className="empty-state" role="status">Загрузка кадра...</div>}
              {!snapshot.loading && snapshot.error && (
                <div className="notice warning" role="status">{snapshot.error}</div>
              )}
              {!snapshot.loading && snapshot.data?.image_url && (
                <img
                  className="camera-preview-image"
                  src={snapshot.data.image_url}
                  alt={`Кадр камеры ${selectedCamera.title}`}
                  width={selectedCamera.image_width}
                  height={selectedCamera.image_height}
                />
              )}
              {!snapshot.loading && !snapshot.error && !snapshot.data?.image_url && (
                <div className="empty-state">API не вернул изображение для этой камеры.</div>
              )}
              {!snapshot.loading && !snapshot.error && snapshot.data?.image_url && <div className="small camera-preview-caption">
                {snapshot.data.captured_at ? formatDate(snapshot.data.captured_at) + ' · ' : ''}
                {snapshot.data.width ?? selectedCamera.image_width} × {snapshot.data.height ?? selectedCamera.image_height}
              </div>}
              </div>
              <section className="section-panel camera-location-panel">
                <h2>Расположение</h2>
                {cameraHasCoordinates(selectedCamera) ? <CameraLocationPreview camera={selectedCamera} />
                  : <div className="empty-state">Координаты камеры не заданы.</div>}
                <dl className="registry-properties">
                  <dt>Координаты</dt><dd>{cameraHasCoordinates(selectedCamera) ? `${selectedCamera.latitude.toFixed(6)}, ${selectedCamera.longitude.toFixed(6)}` : '—'}</dd>
                  <dt>Организация</dt><dd>{selectedCamera.partner_id != null ? partnerNames.get(selectedCamera.partner_id) ?? `#${selectedCamera.partner_id}` : '—'}</dd>
                </dl>
              </section>
              </div>
              <section className="section-panel camera-metadata-panel">
                <h2>Сведения о камере</h2>
                <dl className="registry-properties">
                  <dt>Источник</dt><dd>{selectedCamera.source || '—'}</dd>
                  <dt>Размер кадра</dt><dd>{selectedCamera.image_width} × {selectedCamera.image_height}</dd>
                  <dt>Создана</dt><dd>{formatDate(selectedCamera.created_at)}</dd>
                  <dt>Обновлена</dt><dd>{formatDate(selectedCamera.updated_at)}</dd>
                </dl>
              </section>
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
                onClick={async () => {
                  if (!await confirmPendingChanges()) return;
                  setLabelerReturnRoute('cameras');
                  setCamera(String(selectedCamera.camera_id));
                  loadCameraMeta(selectedCamera.camera_id);
                  setConfirmedHash(routeHref('labeler'));
                  window.setTimeout(() => {
                    setViewMode('cameraMapSelector');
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

      </div>
    </>
  );
}

function AddCameraForm({
  onSave,
  onCancel,
  loading,
  defaultPartnerId
}: {
  onSave: (data: CreateCameraRequest) => Promise<void>;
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
  const request = useRef(0);
  const submitting = useRef(false);
  const dirty = Boolean(title || source || calib || latitude !== '59.9386' || longitude !== '30.3141' || imageWidth !== '1920' || imageHeight !== '1080');
  usePendingChanges(!loading && dirty);

  async function detectSourceSize(nextSource = source) {
    const current = ++request.current;
    const trimmedSource = nextSource.trim();
    if (!trimmedSource) {
      setSizeMessage('Размер будет определён автоматически.');
      setSizeLoading(false);
      return;
    }

    setSizeLoading(true);
    setSizeMessage('Определяем размер источника...');
    try {
      const size = await detectMediaSize(trimmedSource);
      if (current !== request.current) return;
      setImageWidth(String(size.width));
      setImageHeight(String(size.height));
      setSizeMessage(`Определено автоматически: ${size.width} x ${size.height}.`);
    } catch {
      if (current !== request.current) return;
      setImageWidth('1920');
      setImageHeight('1080');
      setSizeMessage('Не удалось прочитать размер в браузере. Используем 1920 x 1080.');
    } finally {
      if (current === request.current) setSizeLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      detectSourceSize(source);
    }, 700);
    return () => { window.clearTimeout(timer); request.current += 1; };
  }, [source]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || submitting.current || sizeLoading) return;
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
    if (![imageWidth, imageHeight].every(value => Number.isInteger(Number(value)) && Number(value) > 0)) {
      setError('Укажите положительные целые ширину и высоту изображения.'); return;
    }
    submitting.current = true;
    try { await onSave({
      title: title.trim(),
      source: source.trim(),
      image_width: parseInt(imageWidth, 10),
      image_height: parseInt(imageHeight, 10),
      latitude: parseFloat(latitude),
      longitude: parseFloat(longitude),
      calib: calibParsed,
      partner_id: defaultPartnerId
    }); } finally { submitting.current = false; }
  }

  return (
    <div className="section-panel" style={{ marginTop: 12 }}>
      <h4 style={{ marginTop: 0 }}>Добавить камеру</h4>
      <form onSubmit={handleSubmit}>
        {error && <div className="notice error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
        <Field label="Название *">
          <Input
            value={title}
            onChange={e => setTitle(e.target.value)}
            aria-label="Название камеры" placeholder="Название камеры"
            required
          />
        </Field>
        <Field label="Источник (видеопоток) *">
          <Input
            value={source}
            onChange={e => {
              setSource(e.target.value);
              setError(undefined);
            }}
            aria-label="Источник видеопотока"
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
        <Field label="Широта *">
          <Input
            type="number"
            step="any"
            min={-90} max={90} aria-label="Широта"
            value={latitude}
            onChange={e => setLatitude(e.target.value)}
            required
          />
        </Field>
        <Field label="Долгота *">
          <Input
            type="number"
            step="any"
            min={-180} max={180} aria-label="Долгота"
            value={longitude}
            onChange={e => setLongitude(e.target.value)}
            required
          />
        </Field>
        <details><summary>Расширенные настройки</summary>
        <div className="row"><Field label="Ширина кадра"><Input aria-label="Ширина кадра" type="number" min={1} step={1} value={imageWidth} onChange={event => setImageWidth(event.target.value)} /></Field>
          <Field label="Высота кадра"><Input aria-label="Высота кадра" type="number" min={1} step={1} value={imageHeight} onChange={event => setImageHeight(event.target.value)} /></Field></div>
        <CalibrationEditor value={calib} onChange={setCalib} />
        </details>
        <div className="row" style={{ marginTop: 12, gap: 8 }}>
          <Button type="submit" disabled={loading || sizeLoading || !title.trim() || !source.trim()}>
            {loading ? 'Создание...' : 'Создать'}
          </Button>
          <Button type="button" variant="ghost" disabled={loading} onClick={async () => { if (await confirmPendingChanges()) onCancel(); }}>Отмена</Button>
        </div>
      </form>
    </div>
  );
}
