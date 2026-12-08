import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Camera } from '@/api/client';
import type { AnalyticsDetectorHealthItem } from '@/api/analytics';
import { listAllZones } from '@/api/zones';
import { useSessionStore } from '@/auth/sessionStore';
import { UiIcon } from '@/components/UiIcon';
import { Button, DataState, StatusPill } from '@/components/UiKit';
import { freshnessLimit, overviewIssues, overviewOccupancy, type IssueSeverity, type OverviewIssue } from '@/dashboard/overview';
import { canAccessRoute } from '@/router/appNavigation';
import { routeHref } from '@/router/routes';
import type { ParkingZone } from '@/types';

type OverviewData = {
  cameras: Camera[] | undefined;
  zones: ParkingZone[] | undefined;
  health: AnalyticsDetectorHealthItem[];
  unavailable: string[];
  loadedAt?: number;
};

const initialData: OverviewData = { cameras: undefined, zones: undefined, health: [], unavailable: [] };
const maxAge = freshnessLimit(import.meta.env.VITE_ANALYTICS_STALE_MINUTES);
const number = new Intl.NumberFormat('ru-RU');
const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

export default function DashboardPage() {
  const partnerId = useSessionStore(state => state.currentPartnerId);
  const canOpenCameras = useSessionStore(state => canAccessRoute('cameras', state));
  const canOpenZones = useSessionStore(state => canAccessRoute('zones', state));
  const canReview = useSessionStore(state => state.hasPermission('analytics.view'));
  const canOpenAnalytics = useSessionStore(state => canAccessRoute('analytics', state));
  const canCreate = useSessionStore(state => state.hasPermission('cameras.create'));
  const canCreateZone = useSessionStore(state => state.hasPermission('zones.create'));
  const canEditZones = useSessionStore(state => state.hasPermission('zones.update'));
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(true);
  const [requestNumber, setRequestNumber] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [severity, setSeverity] = useState<IssueSeverity | 'all'>('all');
  const attentionHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    const requestedAt = Date.now();
    const filters = { partner_id: partnerId };
    void Promise.allSettled([
      canOpenCameras ? api.listCameras(filters, signal) : Promise.resolve(undefined),
      canOpenZones ? listAllZones(filters, signal) : Promise.resolve(undefined),
      canOpenZones && canReview ? api.analytics.detectorHealth({
        ...filters,
        from: new Date(requestedAt - 60 * 60_000).toISOString(),
        to: new Date(requestedAt).toISOString()
      }, signal) : Promise.resolve(undefined)
    ]).then(([cameras, zones, health]) => {
      if (signal.aborted) return;
      const loadedAt = Date.now();
      const unavailable: string[] = [];
      if (cameras.status === 'rejected') unavailable.push('реестр камер');
      if (zones.status === 'rejected') unavailable.push('реестр зон');
      if (health.status === 'rejected') unavailable.push('диагностика распознавания');
      setData(previous => ({
        cameras: cameras.status === 'fulfilled' ? cameras.value : previous.cameras,
        zones: zones.status === 'fulfilled' ? zones.value : previous.zones,
        health: health.status === 'fulfilled' ? health.value?.items ?? [] : [],
        unavailable,
        loadedAt: unavailable.length ? previous.loadedAt : loadedAt
      }));
      setNow(loadedAt);
      setLoading(false);
    });
    return () => controller.abort();
  }, [partnerId, canOpenCameras, canOpenZones, canReview, requestNumber]);

  const occupancy = useMemo(() => overviewOccupancy(data.zones ?? [], now, maxAge), [data.zones, now]);
  const issues = useMemo(
    () => overviewIssues(data.cameras ?? [], data.zones ?? [], data.health, now, maxAge),
    [data.cameras, data.zones, data.health, now]
  );
  const critical = issues.filter(issue => issue.severity === 'critical').length;
  const affected = new Set(issues.map(issue => issue.entity + '-' + issue.objectId)).size;
  const disabledCameras = data.cameras?.filter(camera => camera.is_active === false).length;
  const disabledZones = data.zones?.filter(zone => zone.is_active === false).length;
  const groups = new Map<string, typeof issues>();
  for (const issue of issues) {
    if (severity !== 'all' && severity !== issue.severity) continue;
    const items = groups.get(issue.kind) ?? [];
    items.push(issue);
    groups.set(issue.kind, items);
  }
  const zoneToMark = canEditZones && issues.find(issue => issue.id.startsWith('zone-geometry-'));
  const reviewCameraId = canReview && issues.find(issue => issue.id.startsWith('zone-health-'))?.cameraId;
  const haveResults = data.cameras !== undefined || data.zones !== undefined;

  return (
    <section className="page-stack dashboard-page">
      <div className="page-heading">
        <div>
          <h1>Обзор</h1>
          <p>Парковочная инфраструктура{data.loadedAt && ' · обновлено в ' + time.format(data.loadedAt)}</p>
        </div>
        <div className="dashboard-heading-actions">
          <Button type="button" variant="outline" className="icon-button" aria-label={loading && haveResults ? 'Обновление…' : 'Обновить'}
            title="Обновить показатели" disabled={loading} onClick={() => setRequestNumber(sequence => sequence + 1)}><UiIcon name="refresh" /></Button>
          {canOpenCameras && <a className="button outline dashboard-heading-link" href={routeHref('cameras')}>Все камеры</a>}
          {canOpenAnalytics && <a className="button primary dashboard-heading-link" href={routeHref('analytics')}>Аналитика</a>}
        </div>
      </div>

      {data.unavailable.length > 0 && (
        <div className="notice warning" role="status">Недоступны данные: {data.unavailable.join(', ')}.</div>
      )}

      <div className="metric-grid dashboard-metric-grid" aria-busy={loading}>
        {canOpenCameras && <MetricCard label="Камеры" value={data.cameras?.length}
          detail={data.cameras && number.format(data.cameras.length - (disabledCameras ?? 0)) + ' включены'}
          href={data.cameras && routeHref('cameras')} />}
        {canOpenZones && <>
          <MetricCard label="Парковочные зоны" value={data.zones?.length}
            detail={data.zones && number.format(data.zones.length - (disabledZones ?? 0)) + ' активны'}
            href={data.zones && routeHref('zones')} />
          <MetricCard label="Свободные места" value={occupancy.observedZones ? occupancy.free : undefined}
            detail={occupancy.observedZones
              ? 'Из ' + number.format(occupancy.capacity) + ' мест со свежими данными'
              : (data.zones && 'Свежих наблюдений нет')}
            href={occupancy.observedZones ? routeHref('zones', { attention: 'fresh' }) : undefined} />
        </>}
        <MetricCard label="Требуют внимания" value={haveResults ? affected : undefined}
          detail={haveResults ? number.format(critical) + ' критичных сигналов' : undefined}
          onClick={haveResults ? () => attentionHeading.current?.focus() : undefined} />
      </div>

      <div className="dashboard-overview-grid">
        <section className="section-panel">
          <div className="dashboard-panel-heading">
            <h2 ref={attentionHeading} tabIndex={-1}>Требуют внимания</h2>
          </div>
          <div className="dashboard-severity" role="group" aria-label="Критичность">
            {([
              ['all', 'Все', issues.length],
              ['critical', 'Критичные', critical],
              ['warning', 'Предупреждения', issues.length - critical]
            ] as const).map(([key, title, count]) => (
              <button type="button" key={key} aria-pressed={severity === key} onClick={() => setSeverity(key)}>
                {title} · {count}
              </button>
            ))}
          </div>
          {loading && !haveResults && <DataState tone="loading">Загружаем состояние инфраструктуры…</DataState>}
          {!loading && groups.size === 0 && (
            <DataState tone="empty">
              {haveResults ? <span className="dashboard-empty-copy"><UiIcon name="circle-check" /><span>
                <strong>{severity === 'all' ? 'Нет активных сигналов' : 'В этой категории сигналов нет.'}</strong>
                {severity === 'all' && <small>По доступным камерам и парковочным зонам.</small>}
              </span></span> : 'Состояние инфраструктуры недоступно.'}
            </DataState>
          )}
          {[...groups].map(([kind, items]) => <IssueGroup key={kind} kind={kind} items={items} />)}
        </section>

        {(zoneToMark || canReview || (canOpenCameras && canCreate) || (canOpenZones && canCreateZone)) && (
          <section className="section-panel">
            <h2>Быстрые действия</h2>
            <div className="dashboard-action-grid">
              {zoneToMark && <DashboardAction label="Разметить зону" detail={zoneToMark.title}
                href={routeHref('zones', { zoneId: zoneToMark.objectId })} />}
              {canReview && canOpenAnalytics && <DashboardAction label="Проверить распознавания"
                detail={reviewCameraId ? data.cameras?.find(camera => camera.camera_id === reviewCameraId)?.title ?? 'Камера #' + reviewCameraId : 'История детекций и оценка качества'}
                href={reviewCameraId ? routeHref('analytics', { view: 'camera', cameraId: String(reviewCameraId), section: 'detections' }) : routeHref('analytics', { tab: 'detections' })} />}
              {canOpenZones && canCreateZone && <DashboardAction label="Создать парковочную зону"
                detail="Контур на кадре и геометрия на карте" href={routeHref('zones', { create: '1' })} />}
              {canOpenCameras && canCreate && <DashboardAction label="Добавить камеру" detail="Подключить источник видеопотока"
                href={routeHref('cameras', { create: '1' })} />}
            </div>
          </section>
        )}
      </div>

      {haveResults && (
        <section className="section-panel dashboard-disabled">
          <h2>Отключённые объекты</h2>
          <div className="dashboard-disabled-links">
            {!!disabledCameras && <a href={routeHref('cameras', { status: 'inactive' })}>Камеры · {number.format(disabledCameras)}</a>}
            {!!disabledZones && <a href={routeHref('zones', { status: 'inactive' })}>Зоны · {number.format(disabledZones)}</a>}
            {!!(disabledCameras || disabledZones) && <span>Управляйте активностью объектов в реестрах.</span>}
            {!disabledCameras && !disabledZones && <span>Среди загруженных объектов отключённых нет.</span>}
          </div>
        </section>
      )}
    </section>
  );
}

function IssueGroup({ kind, items }: { kind: string; items: OverviewIssue[] }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, 4);
  return (
    <section className="dashboard-issue-group">
      <h3>
        {kind} <span>{items.length}</span>
        {items[0]?.id.startsWith('camera-coords-') && (
          <a href={routeHref('cameras', { attention: 'coordinates', status: 'active' })}>В реестр</a>
        )}
      </h3>
      <ul>
        {visible.map(issue => (
          <li key={issue.id}>
            <a className="dashboard-issue" href={routeHref(issue.entity, {
              [issue.entity === 'cameras' ? 'cameraId' : 'zoneId']: issue.objectId
            })}>
              <span>
                <strong>{issue.title}</strong>
                {issue.detail && <small>{issue.detail}</small>}
              </span>
              <StatusPill tone={issue.severity === 'critical' ? 'error' : 'warning'}>
                {issue.severity === 'critical' ? 'Критично'
                  : issue.id.startsWith('zone-geometry-') ? 'Разметка'
                  : issue.id.startsWith('camera-coords-') ? 'Координаты'
                  : issue.kind === 'Данные устарели' ? 'Устарело' : 'Внимание'}
              </StatusPill>
            </a>
          </li>
        ))}
      </ul>
      {items.length > 4 && <Button type="button" variant="ghost" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? 'Свернуть' : 'Показать ещё ' + (items.length - 4)}</Button>}
    </section>
  );
}

function DashboardAction({ label, detail, href }: { label: string; detail?: string; href: string }) {
  return (
    <a className="dashboard-action-card" href={href}>
      <span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
      <UiIcon name="arrow-up-right" />
    </a>
  );
}

function MetricCard({ label, value, detail, href, onClick }: {
  label: string;
  value?: number;
  detail?: string;
  href?: string;
  onClick?: () => void;
}) {
  const contents = <>
    <span className="metric-label">{label}</span>
    <strong className="metric-value">{value === undefined ? '—' : number.format(value)}</strong>
    {detail && <span className="dashboard-kpi-detail">{detail}</span>}
  </>;
  if (href) return <a className="metric-card dashboard-metric-link" href={href}>{contents}</a>;
  if (onClick) return <button type="button" className="metric-card dashboard-metric-link" onClick={onClick}>{contents}</button>;
  return <div className="metric-card">{contents}</div>;
}
