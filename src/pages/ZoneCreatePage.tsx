import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { camerasApi, type Camera } from '@/api/cameras';
import { ApiRequestError } from '@/api/http';
import { zonesApi } from '@/api/zones';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Field, Input, Select } from '@/components/UiKit';
import type { MapPoint } from '@/components/ZoneMapSelector';
import { cameraHasCoordinates } from '@/dashboard/overview';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { isZoneQuad } from '@/geometry/zoneGeometry';
import { useShellPageInfo } from '@/layout/shellPageInfo';
import { yandexPoint } from '@/maps/yandex';
import { confirmPendingChanges, setConfirmedHash, usePendingChanges } from '@/router/pendingChanges';
import { routeHref } from '@/router/routes';
import { parseZoneLocationType, ZONE_LOCATION_TYPES, ZONE_LOCATION_TYPE_LABELS, type ParkingZone, type PxPoint } from '@/types';

const tabs = ['Контур на кадре', 'Свойства', 'Геометрия на карте'] as const;
const noOverlays: [] = [];
const YandexZoneGeometryMap = lazy(() => import('@/components/ZoneMapSelector')
  .then(module => ({ default: module.YandexZoneGeometryMap })));

export default function ZoneCreatePage() {
  const canCreate = useSessionStore(state => state.hasPermission('zones.create'));
  const partnerId = useSessionStore(state => state.currentPartnerId);
  const canViewLive = useSessionStore(state => state.hasPermission('admin.monitoring.view'));
  const canViewStored = useSessionStore(state => state.hasPermission('analytics.view') || state.hasPermission('admin.analytics.view'));
  const success = useFeedbackStore(state => state.success);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [cameraId, setCameraId] = useState('');
  const [cameraError, setCameraError] = useState<string>();
  const [loadingCameras, setLoadingCameras] = useState(true);
  const [cameraRetry, setCameraRetry] = useState(0);
  const [tab, setTab] = useState<(typeof tabs)[number]>(tabs[0]);
  const [imagePoints, setImagePoints] = useState<PxPoint[]>([]);
  const [mapPoints, setMapPoints] = useState<MapPoint[]>([]);
  const [fitVersion, setFitVersion] = useState(0);
  const [zoneType, setZoneType] = useState<ParkingZone['zone_type']>('standard');
  const [capacity, setCapacity] = useState('');
  const [pay, setPay] = useState('0');
  const [location, setLocation] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [isAccessible, setIsAccessible] = useState(false);
  const [snapshot, setSnapshot] = useState<{ url?: string; error?: string }>({});
  const [frameRequested, setFrameRequested] = useState(true);
  const [snapshotRetry, setSnapshotRetry] = useState(0);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const savingRef = useRef(false);
  const ignoreMapClickUntil = useRef(0);
  const camera = cameras.find(item => String(item.camera_id) === cameraId);
  const center = useMemo(() => camera && cameraHasCoordinates(camera)
    ? yandexPoint(camera.latitude, camera.longitude) : yandexPoint(59.9386, 30.3141), [camera]);
  const locationType = parseZoneLocationType(location);
  const hasImage = isZoneQuad(imagePoints);
  const hasMap = isZoneQuad(mapPoints.map(({ lng, lat }) => ({ x: lng, y: lat })));
  const hasProperties = Boolean(camera && locationType && capacity.trim() && pay.trim()
    && Number.isSafeInteger(Number(capacity)) && Number(capacity) >= 1
    && Number.isSafeInteger(Number(pay)) && Number(pay) >= 0);
  const dirty = Boolean(cameraId || imagePoints.length || mapPoints.length || capacity || location
    || zoneType !== 'standard' || pay !== '0' || isPrivate || isAccessible);
  usePendingChanges(dirty);
  useShellPageInfo({ detail: 'Создание зоны' });

  useEffect(() => {
    if (!canCreate) return;
    const controller = new AbortController();
    setLoadingCameras(true);
    setCameraError(undefined);
    camerasApi.list({ partner_id: partnerId }, controller.signal).then(data => {
      if (!controller.signal.aborted) setCameras(data.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'ru')));
    }).catch(err => {
      if (!controller.signal.aborted) setCameraError(String(err?.message || err));
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingCameras(false);
    });
    return () => controller.abort();
  }, [partnerId, canCreate, cameraRetry]);

  useEffect(() => {
    if (!camera || !frameRequested || !canCreate || (!canViewLive && !canViewStored)) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    setSnapshot({});
    async function loadFrame(id: number) {
      try {
        let frame;
        try {
          frame = await camerasApi.getSnapshot(id, canViewLive ? 'latest' : 'detection', signal);
        } catch (err) {
          if (signal.aborted || !canViewLive || !canViewStored) throw err;
          frame = await camerasApi.getSnapshot(id, 'detection', signal);
        }
        url = frame.image_url;
        if (!signal.aborted) setSnapshot({ url });
        else if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      } catch (err) {
        if (!signal.aborted) setSnapshot({ error: String(err instanceof Error ? err.message : err) });
      }
    }
    void loadFrame(camera.camera_id);
    return () => {
      controller.abort();
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [camera, canViewLive, canViewStored, canCreate, frameRequested, snapshotRetry]);

  function changeCamera(value: string) {
    setFrameRequested(tab === tabs[0]);
    setCameraId(value);
    setSnapshot({});
    setFrameSize(undefined);
    setImagePoints([]);
    setMapPoints([]);
    setFitVersion(0);
  }

  function addImagePoint(event: MouseEvent<HTMLDivElement>) {
    if (savingRef.current || !frameSize) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.min(frameSize.width - 1, Math.max(0, Math.round((event.clientX - bounds.left) / bounds.width * frameSize.width)));
    const y = Math.min(frameSize.height - 1, Math.max(0, Math.round((event.clientY - bounds.top) / bounds.height * frameSize.height)));
    setImagePoints(points => points.length === 4 ? points : [...points, { x, y }]);
  }

  async function saveZone() {
    if (savingRef.current || !canCreate || !camera || !hasProperties || !hasImage || !hasMap) return;
    savingRef.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const points = imagePoints.map((point, index) => ({
        ...point, latitude: mapPoints[index].lat, longitude: mapPoints[index].lng
      })) as ParkingZone['points'];
      const saved = await zonesApi.create({
        camera_id: camera.camera_id,
        zone_type: zoneType,
        capacity: Number(capacity),
        pay: Number(pay),
        location_type: locationType,
        partner_id: partnerId ?? camera.partner_id ?? undefined,
        is_private: isPrivate,
        is_accessible: isAccessible,
        image_quad: imagePoints,
        image_polygon: imagePoints,
        points
      });
      success(`Зона #${saved.zone_id} создана.`);
      setConfirmedHash(routeHref('zones', { zoneId: String(saved.zone_id) }));
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.status : undefined;
      if (status === 403) setError('Недостаточно прав для создания зоны.');
      else if (status === 400 || status === 422) setError('Сервер отклонил данные зоны. Проверьте свойства и оба контура.');
      else setError('Не удалось сохранить зону. Повторите попытку.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function switchTab(next: (typeof tabs)[number]) {
    if (next === tabs[0]) setFrameRequested(true);
    if (next === tabs[2] && tab !== next && mapPoints.length) setFitVersion(value => value + 1);
    setTab(next);
  }

  if (!canCreate) return <div className="notice warning">Недостаточно прав для создания зоны.</div>;
  const activeTab = tabs.indexOf(tab);

  return <section className="page-stack zone-create">
    <div className="page-heading"><h1>Создать парковочную зону</h1></div>
    <div className="zone-create-tabs" role="tablist" aria-label="Разметка зоны" onKeyDown={event => {
      const indexes: Record<string, number> = { ArrowRight: (activeTab + 1) % tabs.length,
        ArrowLeft: (activeTab + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 };
      const next = indexes[event.key];
      if (next === undefined) return;
      event.preventDefault();
      switchTab(tabs[next]);
      event.currentTarget.querySelector<HTMLButtonElement>(`#zone-tab-${next}`)?.focus();
    }}>
      {tabs.map((label, index) => <button key={label} type="button" id={`zone-tab-${index}`} role="tab"
        tabIndex={label === tab ? 0 : -1} aria-selected={tab === label} aria-controls="zone-create-panel"
        onClick={() => switchTab(label)}>{label}</button>)}
    </div>
    <div className="section-panel zone-create-panel" id="zone-create-panel" role="tabpanel" aria-labelledby={`zone-tab-${activeTab}`}>
      <fieldset className="zone-create-fields" disabled={saving}>
        {(tab === tabs[0] || tab === tabs[1]) && <Field label="Камера" htmlFor="zone-create-camera">
          <Select id="zone-create-camera" value={cameraId} disabled={loadingCameras || Boolean(cameraError) || !cameras.length}
            onChange={event => changeCamera(event.target.value)}>
            <option value="">{loadingCameras ? 'Загрузка камер…' : cameras.length ? 'Выберите камеру' : 'Нет доступных камер'}</option>
            {cameras.map(item => <option key={item.camera_id} value={item.camera_id}>{item.title || 'Камера'} · #{item.camera_id}</option>)}
          </Select>
        </Field>}
        {cameraError && <div className="notice error" role="alert">{cameraError}{' '}
          <Button variant="ghost" onClick={() => setCameraRetry(value => value + 1)}>Повторить</Button>
        </div>}

        {tab === tabs[0] && camera && <>
          <div className="small">Отметьте четыре угла на кадре по порядку. На карте используйте тот же порядок.</div>
          {snapshot.url && <div className="zone-create-frame" onClick={addImagePoint}>
            <img src={snapshot.url} alt="Кадр выбранной камеры" draggable={false}
              onLoad={event => setFrameSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
              onError={() => setSnapshot({ error: 'Не удалось показать кадр камеры.' })} />
            {frameSize && <svg aria-hidden="true" viewBox={`0 0 ${frameSize.width} ${frameSize.height}`} preserveAspectRatio="none">
              <polyline points={(imagePoints.length === 4 ? [...imagePoints, imagePoints[0]] : imagePoints).map(point => `${point.x},${point.y}`).join(' ')} />
            </svg>}
            {frameSize && imagePoints.map((point, index) => <span key={index} className="zone-frame-point"
              style={{ left: `${point.x / frameSize.width * 100}%`, top: `${point.y / frameSize.height * 100}%` }}>{index + 1}</span>)}
          </div>}
          {!canViewLive && !canViewStored && <div className="notice warning">Недостаточно прав для просмотра кадра камеры.</div>}
          {!snapshot.url && !snapshot.error && (canViewLive || canViewStored) && <div className="empty-state" role="status">Загрузка кадра…</div>}
          {snapshot.error && <div className="notice error" role="alert">{snapshot.error}{' '}
            <Button variant="ghost" onClick={() => { setFrameSize(undefined); setSnapshotRetry(value => value + 1); }}>Повторить</Button>
          </div>}
          {imagePoints.length === 4 && !hasImage && <div className="notice warning">Отметьте четыре разные вершины выпуклого контура по порядку.</div>}
          {frameSize && <CoordinateEntry key={cameraId} count={imagePoints.length}
            x={{ label: 'X, пиксели', min: 0, max: frameSize.width - 1, step: 1 }}
            y={{ label: 'Y, пиксели', min: 0, max: frameSize.height - 1, step: 1 }}
            onAdd={point => setImagePoints(points => [...points, point])} />}
          <Button variant="ghost" disabled={!imagePoints.length} onClick={() => setImagePoints(points => points.slice(0, -1))}>Убрать последнюю точку</Button>
        </>}

        {tab === tabs[1] && <div className="zone-create-properties">
          <Field label="Тип зоны" htmlFor="zone-create-type">
            <Select id="zone-create-type" value={zoneType} onChange={event => setZoneType(event.target.value as ParkingZone['zone_type'])}>
              <option value="standard">Стандартная</option><option value="parallel">Параллельная</option>
            </Select>
          </Field>
          <Field label="Вместимость" htmlFor="zone-create-capacity">
            <Input id="zone-create-capacity" type="number" min={1} value={capacity} onChange={event => setCapacity(event.target.value)} />
          </Field>
          <Field label="Цена" htmlFor="zone-create-price">
            <Input id="zone-create-price" type="number" min={0} value={pay} onChange={event => setPay(event.target.value)} />
          </Field>
          <Field label="Расположение" htmlFor="zone-create-location">
            <Select id="zone-create-location" value={location} onChange={event => setLocation(event.target.value)}>
              <option value="">Выберите расположение</option>
              {ZONE_LOCATION_TYPES.map(type => <option value={type} key={type}>{ZONE_LOCATION_TYPE_LABELS[type].split(' - ')[1]}</option>)}
            </Select>
          </Field>
          <label><input type="checkbox" checked={isPrivate} onChange={event => setIsPrivate(event.target.checked)} /> Частная</label>
          <label><input type="checkbox" checked={isAccessible} onChange={event => setIsAccessible(event.target.checked)} /> Для инвалидов</label>
        </div>}

        {tab === tabs[2] && <>
          <div className="small">Отметьте на карте те же четыре угла в порядке, выбранном на кадре.</div>
          <div className="zone-create-map" role="group" aria-label="Карта для разметки зоны">
            <Suspense fallback={<div className="empty-state" role="status">Загрузка карты…</div>}>
              <YandexZoneGeometryMap center={center} points={mapPoints} otherZones={noOverlays} fitVersion={fitVersion}
                onMapClick={point => {
                  if (savingRef.current || Date.now() < ignoreMapClickUntil.current) return;
                  setMapPoints(points => points.length === 4 ? points : [...points, point]);
                }}
                onPointsCommit={points => { if (!savingRef.current) setMapPoints(points); }}
                onInteractionStart={() => { ignoreMapClickUntil.current = Date.now() + 350; }} />
            </Suspense>
          </div>
          {mapPoints.length === 4 && !hasMap && <div className="notice warning">Укажите четыре разные вершины выпуклого контура по порядку.</div>}
          <CoordinateEntry count={mapPoints.length} x={{ label: 'Долгота', min: -180, max: 180 }}
            y={{ label: 'Широта', min: -90, max: 90 }}
            onAdd={({ x, y }) => {
              setMapPoints(points => [...points, { lng: x, lat: y }]);
              setFitVersion(value => value + 1);
            }} />
          <Button variant="ghost" disabled={!mapPoints.length} onClick={() => setMapPoints(points => points.slice(0, -1))}>Убрать последнюю точку</Button>
        </>}
      </fieldset>
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="zone-create-footer">
        {(!hasImage || !hasProperties || !hasMap) && <span className="small">Для сохранения заполните свойства и оба контура.</span>}
        <Button variant="ghost" disabled={saving} onClick={async () => {
          if (await confirmPendingChanges()) setConfirmedHash(routeHref('zones'));
        }}>Отмена</Button>
        <Button disabled={saving || !hasImage || !hasProperties || !hasMap} onClick={() => void saveZone()}>{saving ? 'Сохранение…' : 'Сохранить'}</Button>
      </div>
    </div>
  </section>;
}

type AxisInput = { label: string; min: number; max: number; step?: number };

function CoordinateEntry({ count, x, y, onAdd }: { count: number; x: AxisInput; y: AxisInput; onAdd: (point: PxPoint) => void }) {
  const [xValue, setX] = useState('');
  const [yValue, setY] = useState('');
  return <details className="zone-coordinate-entry">
    <summary>Указать координаты вершины</summary>
    <form className="row zone-coordinate-form" onSubmit={event => {
      event.preventDefault();
      if (count >= 4) return;
      onAdd({ x: Number(xValue), y: Number(yValue) });
      setX('');
      setY('');
      event.currentTarget.querySelector('input')?.focus();
    }}>
      <Field label={x.label} htmlFor="zone-vertex-x">
        <Input id="zone-vertex-x" required type="number" min={x.min} max={x.max} step={x.step ?? 'any'} value={xValue}
          disabled={count >= 4} onChange={event => setX(event.target.value)} />
      </Field>
      <Field label={y.label} htmlFor="zone-vertex-y">
        <Input id="zone-vertex-y" required type="number" min={y.min} max={y.max} step={y.step ?? 'any'} value={yValue}
          disabled={count >= 4} onChange={event => setY(event.target.value)} />
      </Field>
      <Button type="submit" variant="outline" disabled={count >= 4}>Добавить вершину ({count}/4)</Button>
    </form>
  </details>;
}
