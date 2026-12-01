import { useEffect, useMemo, useState } from 'react';
import { api } from '@/api/client';
import { Button } from '@/components/UiKit';
import { UiIcon } from '@/components/UiIcon';
import { navigate } from '@/router/routes';
import { canAccessRoute } from '@/router/appNavigation';
import { useSessionStore } from '@/auth/sessionStore';
import type { Camera } from '@/api/client';
import type { ParkingZone } from '@/types';

type DashboardState = {
  loading: boolean;
  cameras: Camera[];
  zones: ParkingZone[];
  camerasReady: boolean;
  zonesReady: boolean;
  error?: string;
};

function formatDate(dateStr?: string) {
  if (!dateStr) return '—';
  try {
    return new Date(dateStr).toLocaleString('ru-RU');
  } catch {
    return dateStr;
  }
}

function formatConfidence(value?: number) {
  if (typeof value !== 'number') return '—';
  return `${(value * 100).toFixed(0)}%`;
}

function getRejectedStatus(result: PromiseSettledResult<unknown>) {
  if (result.status !== 'rejected') return undefined;
  const reason = result.reason as { status?: unknown } | undefined;
  return typeof reason?.status === 'number' ? reason.status : undefined;
}

function formatDashboardLoadError(results: Array<{
  label: string;
  result: PromiseSettledResult<unknown>;
  ignoreStatuses?: number[];
}>) {
  const failed = results
    .filter(({ result, ignoreStatuses }) => {
      if (result.status !== 'rejected') return false;
      const status = getRejectedStatus(result);
      return !status || !ignoreStatuses?.includes(status);
    })
    .map(result => result.label);

  if (!failed.length) return undefined;
  return `Не удалось обновить: ${failed.join(', ')}. Остальные данные загружены.`;
}

export default function DashboardPage() {
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const canOpenCameras = useSessionStore(state => canAccessRoute('cameras', state));
  const canOpenZones = useSessionStore(state => canAccessRoute('zones', state));
  const canOpenUsers = useSessionStore(state => canAccessRoute('users', state));
  const canOpenAnalytics = useSessionStore(state => canAccessRoute('analytics', state));
  const [state, setState] = useState<DashboardState>({
    loading: true,
    cameras: [],
    zones: [],
    camerasReady: false,
    zonesReady: false
  });

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setState(prev => ({ ...prev, loading: true, error: undefined }));
      try {
        const [cameras, zones] = await Promise.allSettled([
          api.listCameras({ partner_id: currentPartnerId }),
          api.listZones({ partner_id: currentPartnerId })
        ]);

        if (cancelled) return;

        setState({
          loading: false,
          cameras: cameras.status === 'fulfilled' ? cameras.value : [],
          zones: zones.status === 'fulfilled' ? zones.value : [],
          camerasReady: cameras.status === 'fulfilled',
          zonesReady: zones.status === 'fulfilled',
          error: formatDashboardLoadError([
            { label: 'камеры', result: cameras, ignoreStatuses: [401, 403] },
            { label: 'зоны', result: zones }
          ])
        });
      } catch (error: any) {
        if (!cancelled) {
          setState({
            loading: false,
            cameras: [],
            zones: [],
            camerasReady: false,
            zonesReady: false,
            error: String(error?.message || error)
          });
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [currentPartnerId]);

  const metrics = useMemo(() => {
    const activeCameras = state.cameras.filter(camera => camera.is_active !== false);
    const inactiveCameras = state.cameras.length - activeCameras.length;
    const paidZones = state.zones.filter(zone => zone.pay > 0);
    const activeZones = state.zones.filter(zone => zone.is_active !== false);
    const freePlaces = state.zones.reduce((sum, zone) => {
      if (typeof zone.free_count === 'number') return sum + zone.free_count;
      if (typeof zone.occupied === 'number') return sum + Math.max(0, zone.capacity - zone.occupied);
      return sum;
    }, 0);
    const avgConfidenceZones = state.zones.filter(zone => typeof zone.confidence === 'number');
    const avgConfidence = avgConfidenceZones.length
      ? avgConfidenceZones.reduce((sum, zone) => sum + (zone.confidence ?? 0), 0) / avgConfidenceZones.length
      : undefined;

    return {
      activeCameras: activeCameras.length,
      inactiveCameras,
      paidZones: paidZones.length,
      activeZones: activeZones.length,
      freePlaces,
      avgConfidence
    };
  }, [state.cameras, state.zones]);

  const staleCameras = useMemo(
    () =>
      [...state.cameras]
        .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))
        .slice(0, 5),
    [state.cameras]
  );

  const zoneWatchlist = useMemo(
    () =>
      [...state.zones]
        .sort((a, b) => {
          const aFree = typeof a.free_count === 'number' ? a.free_count : (typeof a.occupied === 'number' ? Math.max(0, a.capacity - a.occupied) : Number.MAX_SAFE_INTEGER);
          const bFree = typeof b.free_count === 'number' ? b.free_count : (typeof b.occupied === 'number' ? Math.max(0, b.capacity - b.occupied) : Number.MAX_SAFE_INTEGER);
          return aFree - bFree;
        })
        .slice(0, 5),
    [state.zones]
  );

  const camerasWithoutMap = useMemo(
    () => state.cameras.filter(camera => camera.latitude === null || camera.latitude === undefined || camera.longitude === null || camera.longitude === undefined).slice(0, 4),
    [state.cameras]
  );

  const zonesWithoutGeometry = useMemo(
    () =>
      state.zones
        .filter(zone => {
          const hasImageGeometry = (zone.image_polygon ?? zone.image_quad)?.length === 4;
          const hasMapGeometry = Boolean(zone.geometry?.coordinates?.[0]?.length) || zone.points.some(point => point.latitude !== null && point.longitude !== null);
          return !hasImageGeometry || !hasMapGeometry;
        })
        .slice(0, 4),
    [state.zones]
  );

  return (
    <section className="page-stack dashboard-page">
      <div className="page-heading">
        <div>
          <h1>Обзор</h1>
          <p>Парковочная инфраструктура</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {canOpenCameras && <Button variant="outline" onClick={() => navigate('cameras')}>Все камеры</Button>}
          {canOpenAnalytics && <Button onClick={() => navigate('analytics')}>Аналитика</Button>}
        </div>
      </div>

      {state.error && <div className="notice warning" role="alert">{state.error}</div>}

      <div className="metric-grid dashboard-metric-grid" aria-busy={state.loading}>
        <MetricCard label="Камеры" value={state.camerasReady ? state.cameras.length : '—'}
          hint={state.camerasReady ? `${metrics.activeCameras} активных · ${metrics.inactiveCameras} неактивных` : undefined} />
        <MetricCard label="Парковочные зоны" value={state.zonesReady ? state.zones.length : '—'}
          hint={state.zonesReady ? `${metrics.activeZones} активных · ${metrics.paidZones} платных` : undefined} />
        <MetricCard label="Свободные места" value={state.zonesReady ? metrics.freePlaces : '—'} />
        <MetricCard label="Средняя уверенность" value={formatConfidence(metrics.avgConfidence)} />
      </div>

      <div className="details-grid dashboard-primary-grid">
        <div className="section-panel dashboard-watchlist-panel">
          <div className="dashboard-panel-heading">
            <h2>Зоны с наименьшим числом свободных мест</h2>
            <Button variant="ghost" onClick={() => navigate('zones')}>Все зоны</Button>
          </div>
          <div className="dashboard-list dashboard-watchlist">
            {zoneWatchlist.map(zone => {
              const freeCount = typeof zone.free_count === 'number'
                ? zone.free_count
                : typeof zone.occupied === 'number'
                  ? Math.max(0, zone.capacity - zone.occupied)
                  : '—';

              return (
                <button
                  type="button"
                  key={String(zone.id)}
                  className="dashboard-list-item"
                  onClick={() => navigate('zones')}
                >
                  <div>
                    <strong>Зона #{String(zone.id)}</strong>
                    <div className="small">Камера #{zone.camera_id} · {zone.zone_type}</div>
                  </div>
                  <div className="dashboard-item-meta">
                    <strong>{freeCount} свободно</strong>
                    <span className="small">Уверенность: {formatConfidence(zone.confidence)}</span>
                  </div>
                </button>
              );
            })}
            {!zoneWatchlist.length && <div className="empty-state">Зоны пока не загружены.</div>}
          </div>
        </div>

        <div className="section-panel">
          <h2>Быстрые действия</h2>
          <div className="dashboard-action-grid">
            {canOpenCameras && <DashboardAction label="Проверить камеры" onClick={() => navigate('cameras')} />}
            {canOpenZones && <DashboardAction label="Проверить зоны" onClick={() => navigate('zones')} />}
            <DashboardAction label="Открыть профиль" onClick={() => navigate('profile')} />
            {canOpenUsers && <DashboardAction label="Управлять пользователями" onClick={() => navigate('users')} />}
          </div>
        </div>
      </div>

      <div className="details-grid dashboard-summary-grid">
        <div className="section-panel">
          <h2>Камеры без координат</h2>
          <div className="dashboard-list">
            {camerasWithoutMap.map(camera => (
              <button
                type="button"
                key={camera.camera_id}
                className="dashboard-list-item"
                onClick={() => navigate('cameras')}
              >
                <div>
                  <strong>{camera.title}</strong>
                  <div className="small">#{camera.camera_id}</div>
                </div>
                <span className="small">Координаты не заданы</span>
              </button>
            ))}
            {!camerasWithoutMap.length && (
              <div className="empty-state">{state.camerasReady ? 'Камер без координат нет.' : 'Список камер недоступен.'}</div>
            )}
          </div>
        </div>

        <div className="section-panel">
          <h2>Зоны с неполной геометрией</h2>
          <div className="dashboard-list">
            {zonesWithoutGeometry.map(zone => (
              <button
                type="button"
                key={String(zone.id)}
                className="dashboard-list-item"
                onClick={() => navigate('zones')}
              >
                <div>
                  <strong>Зона #{String(zone.id)}</strong>
                  <div className="small">Камера #{zone.camera_id}</div>
                </div>
                <div className="dashboard-item-meta">
                  <span className="small">Кадр: {(zone.image_polygon ?? zone.image_quad)?.length ?? 0}/4</span>
                  <span className="small">Карта: {zone.points.filter(point => point.latitude !== null && point.longitude !== null).length}/4</span>
                </div>
              </button>
            ))}
            {!zonesWithoutGeometry.length && (
              <div className="empty-state">{state.zonesReady ? 'Зон с неполной геометрией нет.' : 'Список зон недоступен.'}</div>
            )}
          </div>
        </div>

        <div className="section-panel">
          <h2>Недавно обновлённые камеры</h2>
          <div className="dashboard-list">
            {staleCameras.map(camera => (
              <button
                type="button"
                key={camera.camera_id}
                className="dashboard-list-item"
                onClick={() => navigate('cameras')}
              >
                <div>
                  <strong>{camera.title}</strong>
                  <div className="small">#{camera.camera_id} • {camera.source}</div>
                </div>
                <div className="dashboard-item-meta">
                  <span className={`status-pill ${camera.is_active === false ? 'paused' : 'active'}`}>
                    {camera.is_active === false ? 'Неактивна' : 'Активна'}
                  </span>
                  <span className="small">{formatDate(camera.updated_at)}</span>
                </div>
              </button>
            ))}
            {!staleCameras.length && <div className="empty-state">Камеры пока не загружены.</div>}
          </div>
        </div>
      </div>
    </section>
  );
}

function DashboardAction({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="dashboard-action-card" onClick={onClick}>
      <strong>{label}</strong>
      <UiIcon name="arrow-up-right" />
    </button>
  );
}

function MetricCard({
  label,
  value,
  hint
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="metric-card">
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      {hint && <div className="dashboard-kpi-detail">{hint}</div>}
    </div>
  );
}
