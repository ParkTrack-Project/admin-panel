import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Camera, CameraSnapshot, CameraSnapshotMode } from '@/api/cameras';
import { fetchCachedCameraSnapshot, invalidateCameraSnapshot } from '@/api/cameraSnapshotCache';
import { useSessionStore } from '@/auth/sessionStore';
import { cameraHasCoordinates, freshnessLimit, overviewOccupancy } from '@/dashboard/overview';
import { useYandexMap } from '@/maps/useYandexMap';
import { yandexPoint } from '@/maps/yandex';
import type { ParkingZone } from '@/types';
import { Button } from '../UiKit';
import { UiIcon } from '../UiIcon';
import { CAMERA_SNAPSHOT_MODE_CONTENT, CameraSnapshotModeSelector, canViewCameraSnapshotMode, defaultCameraSnapshotMode } from '../CameraSnapshotModeSelector';
import { formatCameraDate } from './formatCameraDate';

type SnapshotResult = { key: string; data?: CameraSnapshot; error?: string };

function useCameraSnapshot(cameraId: number, active: boolean) {
  const canViewStoredSnapshots = useSessionStore(state => state.hasPermission('analytics.view'));
  const canViewLiveSnapshot = useSessionStore(state => state.hasPermission('admin.monitoring.view'));
  const access = { canViewStoredSnapshots, canViewLiveSnapshot };
  const [preferredMode, setMode] = useState<CameraSnapshotMode>(() => defaultCameraSnapshotMode(access));
  const mode = canViewCameraSnapshotMode(preferredMode, access) ? preferredMode : defaultCameraSnapshotMode(access);
  const allowed = canViewCameraSnapshotMode(mode, access);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<SnapshotResult>();
  const key = `${cameraId}:${mode}:${revision}`;
  const current = result?.key === key ? result : undefined;
  const snapshot = allowed ? current ? { ...current, loading: false } : { loading: true, data: undefined, error: undefined }
    : { loading: false, data: undefined, error: 'Недостаточно прав для просмотра снимков этой камеры.' };

  useEffect(() => {
    if (!active || !allowed) return;
    let cancelled = false;
    void fetchCachedCameraSnapshot(cameraId, mode).then(data => {
      if (!cancelled) setResult({ key, data });
    }).catch(error => {
      if (!cancelled) setResult({ key, error: error instanceof Error ? error.message : String(error) });
    });
    return () => { cancelled = true; };
  }, [active, allowed, cameraId, mode, key]);

  function refresh() {
    if (!allowed) return;
    invalidateCameraSnapshot(cameraId, mode);
    setRevision(value => value + 1);
  }

  return { snapshot, mode, setMode, refresh, allowed, ...access,
    failImage: () => setResult({ key, error: 'Не удалось загрузить изображение. Обновите кадр.' }) };
}

function CameraLocationPreview({ camera }: { camera: Camera }) {
  const host = useRef<HTMLDivElement>(null);
  const { latitude, longitude } = camera;
  const { map, ymaps, loading } = useYandexMap(host, { center: yandexPoint(latitude, longitude), zoom: 16, controls: [] });
  useLayoutEffect(() => {
    if (!map || !ymaps || !host.current) return;
    map.behaviors.disable(['scrollZoom', 'drag', 'dblClickZoom', 'multiTouch']);
    const marker = new ymaps.Placemark(yandexPoint(latitude, longitude), {}, {
      preset: 'islands#circleDotIcon', iconColor: '#126342'
    });
    map.geoObjects.add(marker);
    const observer = new ResizeObserver(entries => {
      if (entries[0].contentRect.width > 0 && entries[0].contentRect.height > 0) map.container.fitToViewport();
    });
    observer.observe(host.current);
    return () => { observer.disconnect(); map.geoObjects.remove(marker); };
  }, [map, ymaps, latitude, longitude]);

  return <div className="camera-location-preview">
    <div ref={host} className="camera-location-map" role="img" aria-label="Расположение камеры на карте" aria-hidden={!map} />
    {!map && <div className="camera-location-empty" role="status">
      <UiIcon name="video" />
      <strong>{loading ? 'Загрузка карты…' : 'Карта недоступна'}</strong>
      {!loading && <small>Координаты камеры доступны ниже.</small>}
    </div>}
  </div>;
}

type CameraOverviewProps = {
  camera: Camera;
  active: boolean;
  canViewZones: boolean;
  zones?: ParkingZone[];
  zonesError: boolean;
  partnerName?: string;
};

export default function CameraOverview({ camera, active, canViewZones, zones, zonesError, partnerName }: CameraOverviewProps) {
  const { snapshot, mode, setMode, refresh, failImage, allowed, canViewStoredSnapshots, canViewLiveSnapshot } = useCameraSnapshot(camera.camera_id, active);
  const preview = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string>();

  useEffect(() => {
    if (!active) return;
    const sync = () => setFullscreen(document.fullscreenElement === preview.current);
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [active]);

  async function toggleFullscreen() {
    if (!preview.current) return;
    try {
      if (document.fullscreenElement === preview.current) await document.exitFullscreen();
      else await preview.current.requestFullscreen();
      setFullscreenError(undefined);
    } catch {
      setFullscreenError('Не удалось открыть кадр на весь экран.');
    }
  }

  if (!active) return null;

  const now = Date.now();
  const capacity = zones?.reduce((total, zone) => total + (Number.isFinite(zone.capacity) ? zone.capacity : 0), 0);
  const occupancy = overviewOccupancy(zones ?? [], now, freshnessLimit(import.meta.env.VITE_ANALYTICS_STALE_MINUTES));
  const capturedAt = Date.parse(snapshot.data?.captured_at ?? '');
  const age = Number.isFinite(capturedAt) && capturedAt <= now ? Math.floor((now - capturedAt) / 60_000) : undefined;
  const content = CAMERA_SNAPSHOT_MODE_CONTENT[mode];
  const fullscreenLabel = fullscreen ? 'Выйти из полноэкранного режима' : 'Открыть кадр на весь экран';
  const hasCoordinates = cameraHasCoordinates(camera);

  return <div className="camera-overview">
    <div className="metric-grid camera-detail-metrics">
      <div className="metric-card">
        <div className="metric-label">Состояние</div>
        <strong className="camera-state-value">{camera.is_active === false ? 'Отключена' : 'Включена'}</strong>
        <div className="small">Обновлена {formatCameraDate(camera.updated_at)}</div>
      </div>
      {canViewZones && <>
        <div className="metric-card">
          <div className="metric-label">Связанные зоны</div>
          <strong className="metric-value">{zones?.length ?? '—'}</strong>
          <div className="dashboard-kpi-detail">{zones ? zones.filter(zone => zone.is_active !== false).length + ' активных' : zonesError ? 'Данные недоступны' : 'Загрузка зон…'}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Мест в зонах</div>
          <strong className="metric-value">{capacity ?? '—'}</strong>
          <div className="dashboard-kpi-detail">{occupancy.observedZones ? occupancy.free + ' свободно по свежим данным' : 'Нет свежих наблюдений'}</div>
        </div>
      </>}
      <div className="metric-card">
        <div className="metric-label">Свежесть кадра</div>
        <strong className="metric-value">{age === undefined ? '—' : age < 60 ? age + ' мин' : Math.floor(age / 60) + ' ч'}</strong>
        <div className="small">{snapshot.loading ? 'Загрузка кадра…' : snapshot.data?.captured_at ? formatCameraDate(snapshot.data.captured_at) : 'Нет времени съёмки'}</div>
      </div>
    </div>
    <div className="camera-overview-grid">
      <div className="camera-preview" ref={preview}>
        <div className="camera-preview-header">
          <div>
            <h3>{content.title}</h3>
            <div className="small">{content.description}</div>
          </div>
          <div className="camera-preview-actions">
            <CameraSnapshotModeSelector value={mode} canViewStoredSnapshots={canViewStoredSnapshots}
              canViewLiveSnapshot={canViewLiveSnapshot} onChange={setMode} presentation="icons" />
            {snapshot.data?.image_url && <Button variant="ghost" className="icon-button" onClick={() => void toggleFullscreen()}
              title={fullscreenLabel} aria-label={fullscreenLabel}><UiIcon name={fullscreen ? 'x' : 'arrow-up-right'} /></Button>}
            <Button variant="ghost" className="icon-button" onClick={refresh} disabled={!allowed || snapshot.loading}
              title="Обновить кадр" aria-label="Обновить кадр"><UiIcon name="refresh" /></Button>
          </div>
        </div>
        {fullscreenError && <p className="notice warning" role="alert">{fullscreenError}</p>}
        {snapshot.loading ? <div className="empty-state" role="status">Загрузка кадра...</div>
          : snapshot.error ? <div className="notice warning" role="status">{snapshot.error}</div>
            : snapshot.data?.image_url ? <>
              <img className="camera-preview-image" src={snapshot.data.image_url} alt={`Кадр камеры ${camera.title}`}
                width={camera.image_width} height={camera.image_height} referrerPolicy="no-referrer" onError={failImage} />
              <div className="small camera-preview-caption">
                {snapshot.data.captured_at ? formatCameraDate(snapshot.data.captured_at) + ' · ' : ''}
                {snapshot.data.width ?? camera.image_width} × {snapshot.data.height ?? camera.image_height}
              </div>
            </> : <div className="empty-state">API не вернул изображение для этой камеры.</div>}
      </div>
      <section className="section-panel camera-location-panel">
        <h2>Расположение</h2>
        {hasCoordinates ? <CameraLocationPreview camera={camera} /> : <div className="empty-state">Координаты камеры не заданы.</div>}
        <dl className="registry-properties">
          <dt>Координаты</dt><dd>{hasCoordinates ? `${camera.latitude.toFixed(6)}, ${camera.longitude.toFixed(6)}` : '—'}</dd>
          <dt>Организация</dt><dd>{partnerName ?? (camera.partner_id != null ? `#${camera.partner_id}` : '—')}</dd>
        </dl>
      </section>
    </div>
    <section className="section-panel camera-metadata-panel">
      <h2>Сведения о камере</h2>
      <dl className="registry-properties">
        <dt>Источник</dt><dd>{camera.source || '—'}</dd>
        <dt>Размер кадра</dt><dd>{camera.image_width} × {camera.image_height}</dd>
        <dt>Создана</dt><dd>{formatCameraDate(camera.created_at)}</dd>
        <dt>Обновлена</dt><dd>{formatCameraDate(camera.updated_at)}</dd>
      </dl>
    </section>
  </div>;
}
