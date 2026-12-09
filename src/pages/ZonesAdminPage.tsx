import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { camerasApi, type Camera } from '@/api/cameras';
import { ApiRequestError } from '@/api/http';
import { zonesApi } from '@/api/zones';
import { Button, DataState, Field, Input, Select, StatusPill } from '@/components/UiKit';
import { routeHref, routeQuery } from '@/router/routes';
import { analyticsReturnHref } from '@/router/analyticsViewState';
import { canAccessRoute } from '@/router/appNavigation';
import { confirmPendingChanges, setConfirmedHash, usePendingChanges } from '@/router/pendingChanges';
import { formatZoneLocationType, parseZoneLocationType, ZONE_LOCATION_TYPES, ZONE_LOCATION_TYPE_LABELS, type ParkingZone } from '@/types';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useSessionStore } from '@/auth/sessionStore';
import { useShellPageInfo } from '@/layout/shellPageInfo';
import ZonesRegistry from './ZonesRegistry';
import ZoneCreatePage from './ZoneCreatePage';
import ZoneGeometryPreviews from './ZoneGeometryPreviews';
import '@/styles/zones.css';

type ZoneEditorState = {
  zoneType: ParkingZone['zone_type'];
  capacity: string;
  pay: string;
  locationType: string;
  isActive: boolean;
  isPrivate: boolean;
  isAccessible: boolean;
};

function formatDate(dateStr?: string) {
  const value = Date.parse(dateStr ?? '');
  return Number.isFinite(value) ? <time dateTime={dateStr}>{new Date(value).toLocaleString('ru-RU')}</time> : '—';
}

const zoneTypes: Record<ParkingZone['zone_type'], string> = {
  standard: 'Стандартная', parallel: 'Параллельная', disabled: 'Для людей с инвалидностью'
};

function zoneToEditor(zone: ParkingZone): ZoneEditorState {
  return {
    zoneType: zone.zone_type,
    capacity: String(zone.capacity),
    pay: String(zone.pay),
    locationType: zone.location_type ?? '',
    isActive: zone.is_active !== false,
    isPrivate: zone.is_private === true,
    isAccessible: zone.is_accessible === true
  };
}

function normalizeEditor(editor: ZoneEditorState) {
  return {
    zoneType: editor.zoneType,
    capacity: editor.capacity.trim(),
    pay: editor.pay.trim(),
    locationType: editor.locationType.trim(),
    isActive: editor.isActive,
    isPrivate: editor.isPrivate,
    isAccessible: editor.isAccessible
  };
}

export default function ZonesAdminPage() {
  const query = routeQuery();
  if (query.has('create')) return <ZoneCreatePage />;
  const zoneId = query.get('zoneId');
  const from = query.get('from');
  const registryHref = from?.startsWith('#/zones?') && !routeQuery(from).has('zoneId') && !routeQuery(from).has('create')
    ? from : routeHref('zones');
  return zoneId ? <ZoneDetails zoneId={zoneId} registryHref={registryHref} /> : <ZonesRegistry query={query} />;
}

function ZoneDetails({ zoneId, registryHref }: { zoneId: string; registryHref: string }) {
  const notifySuccess = useFeedbackStore(state => state.success);
  const confirmAction = useFeedbackStore(state => state.confirm);
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const canEdit = useSessionStore(state => state.hasPermission('zones.update'));
  const canDelete = useSessionStore(state => state.hasPermission('zones.delete'));
  const canViewCameras = useSessionStore(state => canAccessRoute('cameras', state));
  const canViewAnalytics = useSessionStore(state => canAccessRoute('analytics', state));
  const [selectedZone, setSelectedZone] = useState<ParkingZone>();
  const [camera, setCamera] = useState<Camera>();
  const [editor, setEditor] = useState<ZoneEditorState>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [loadError, setLoadError] = useState<{ message: string; retryable: boolean }>();
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);
  const cameraId = selectedZone?.camera_id;
  useShellPageInfo({ detail: `Зона #${zoneId}` });

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(undefined);
    zonesApi.get(zoneId, controller.signal).then(zone => {
      if (controller.signal.aborted) return;
      if (currentPartnerId !== undefined && zone.partner_id !== currentPartnerId) {
        setLoadError({ message: 'Зона недоступна в выбранной организации.', retryable: false });
        return;
      }
      setSelectedZone(zone);
      setEditor(zoneToEditor(zone));
    }).catch(err => {
      if (controller.signal.aborted) return;
      const status = err instanceof ApiRequestError ? err.status : undefined;
      if (status === 403) setLoadError({ message: 'Недостаточно прав для просмотра зоны.', retryable: false });
      else if (status === 404) setLoadError({ message: 'Зона не найдена.', retryable: false });
      else setLoadError({ message: 'Не удалось загрузить зону.', retryable: true });
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [zoneId, currentPartnerId, retry]);

  useEffect(() => {
    if (!cameraId || !canViewCameras) return;
    const controller = new AbortController();
    camerasApi.get(cameraId, controller.signal).then(result => {
      if (!controller.signal.aborted) setCamera(result);
    }).catch(() => {
      // The camera ID still identifies the linked object if its name is unavailable.
    });
    return () => controller.abort();
  }, [cameraId, canViewCameras]);

  const hasEditorChanges = Boolean(selectedZone && editor &&
    JSON.stringify(normalizeEditor(editor)) !== JSON.stringify(normalizeEditor(zoneToEditor(selectedZone))));
  usePendingChanges(hasEditorChanges);

  async function followLink(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const href = event.currentTarget.hash;
    if (!saving.current && await confirmPendingChanges()) setConfirmedHash(href);
  }

  async function onSaveZone() {
    if (!selectedZone || !editor || saving.current || !canEdit) return;
    const previous = normalizeEditor(zoneToEditor(selectedZone));
    const draft = normalizeEditor(editor);
    const capacity = Number(editor.capacity);
    const pay = Number(editor.pay);
    if (draft.capacity !== previous.capacity && (!draft.capacity || !Number.isSafeInteger(capacity) || capacity < 1)) {
      setError('Вместимость зоны должна быть целым числом не меньше 1.');
      return;
    }
    if (draft.pay !== previous.pay && (!draft.pay || !Number.isSafeInteger(pay) || pay < 0)) {
      setError('Цена зоны должна быть целым неотрицательным числом.');
      return;
    }
    saving.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const updated = await zonesApi.update(selectedZone.id, {
        zone_type: draft.zoneType !== previous.zoneType ? draft.zoneType : undefined,
        capacity: draft.capacity !== previous.capacity ? capacity : undefined,
        pay: draft.pay !== previous.pay ? pay : undefined,
        location_type: draft.locationType !== previous.locationType ? parseZoneLocationType(draft.locationType) : undefined,
        is_active: draft.isActive !== previous.isActive ? draft.isActive : undefined,
        is_private: draft.isPrivate !== previous.isPrivate ? draft.isPrivate : undefined,
        is_accessible: draft.isAccessible !== previous.isAccessible ? draft.isAccessible : undefined
      });
      setSelectedZone(updated);
      setEditor(zoneToEditor(updated));
      notifySuccess('Настройки зоны сохранены.');
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function onDeleteZone() {
    if (!selectedZone || saving.current || !canDelete) return;
    if (!await confirmAction({
      title: 'Удалить зону?',
      message: `Зона #${selectedZone.id} будет удалена. Это действие нельзя отменить.`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    })) return;
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      await zonesApi.delete(selectedZone.id);
      notifySuccess(`Зона #${selectedZone.id} удалена.`);
      setConfirmedHash(registryHref);
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const cameraName = camera?.title?.trim() || (cameraId ? `Камера #${cameraId}` : '—');
  const linkToEditor = (mode: 'frame' | 'map', label: string) => canEdit && <a href={routeHref('labeler', {
    zoneId, geometry: mode, ...(registryHref !== routeHref('zones') && { from: registryHref })
  })} onClick={followLink}>{label}</a>;
  return (
    <section className="page-stack">
      <div><a href={registryHref} onClick={followLink}>← К списку зон</a></div>
      {loading && <DataState tone="loading">Загрузка зоны…</DataState>}
      {loadError && <DataState tone={loadError.retryable ? 'error' : 'empty'}>{loadError.message}{' '}
        {loadError.retryable && <Button variant="ghost" onClick={() => setRetry(value => value + 1)}>Повторить</Button>}
      </DataState>}
      {error && <div className="notice error" role="alert">{error}</div>}
      {selectedZone && <div className="section-panel zone-detail-panel">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h1 style={{ margin: 0 }}>Зона #{selectedZone.id}</h1>
                <div className="zone-geometry-actions">
                  {canViewCameras && cameraId ? <a href={routeHref('cameras', { cameraId: String(cameraId) })} onClick={followLink}>{cameraName}</a> : <span>{cameraName}</span>}
                  {canViewAnalytics && <a href={analyticsReturnHref(routeQuery().get('fromAnalytics')) ?? routeHref('analytics', { view: 'zone', zoneId })} onClick={followLink}>Аналитика зоны</a>}
                </div>
              </div>
              <StatusPill tone={selectedZone.is_active === false ? 'neutral' : 'success'}>{selectedZone.is_active === false ? 'Отключена' : 'Активна'}</StatusPill>
            </div>

            <div className="details-grid zone-details-grid">
              <div className="detail-card">
                <div className="metric-label">Тип</div>
                <div className="detail-value">{zoneTypes[selectedZone.zone_type] ?? selectedZone.zone_type}</div>
              </div>
              <div className="detail-card">
                <div className="metric-label">Занято</div>
                <div className="detail-value">{selectedZone.occupied ?? '—'}</div>
              </div>
              <div className="detail-card">
                <div className="metric-label">Вместимость</div>
                <div className="detail-value">{selectedZone.capacity}</div>
              </div>
              <div className="detail-card">
                <div className="metric-label">Свободно</div>
                <div className="detail-value">
                  {selectedZone.free_count ?? (typeof selectedZone.occupied === 'number' ? Math.max(0, selectedZone.capacity - selectedZone.occupied) : '—')}
                </div>
              </div>
              <div className="detail-card">
                <div className="metric-label">Цена</div>
                <div className="detail-value">{selectedZone.pay}</div>
              </div>
            </div>

            <div className="details-grid zone-meta-grid">
              <div className="detail-card">
                <div className="metric-label">Уверенность распознавания</div>
                <div className="detail-value">
                  {typeof selectedZone.confidence === 'number'
                    ? `${selectedZone.confidence.toFixed(2)}${selectedZone.confidence_level ? ` (${selectedZone.confidence_level})` : ''}`
                    : '—'}
                </div>
              </div>
              <div className="detail-card">
                <div className="metric-label">Тип расположения</div>
                <div className="detail-value">{formatZoneLocationType(selectedZone.location_type)}</div>
              </div>
              <div className="detail-card">
                <div className="metric-label">Доступность</div>
                <div className="detail-value">
                  {selectedZone.is_private ? 'Частная' : 'Публичная'} / {selectedZone.is_accessible ? 'Инвалидная' : 'Обычная'}
                </div>
              </div>
            </div>

            <div className="zone-geometry-summary">
              <div className="small">Создано: {formatDate(selectedZone.created_at)}</div>
              <div className="small">Обновлено: {formatDate(selectedZone.updated_at)}</div>
              <div className="small">Время наблюдения занятости: {formatDate(selectedZone.occupancy_updated_at)}</div>
            </div>

            <ZoneGeometryPreviews zone={selectedZone} camera={camera}
              frameLink={linkToEditor('frame', 'Редактировать контур на кадре')} mapLink={linkToEditor('map', 'Редактировать геометрию на карте')} />

            {canEdit && editor && (
              <fieldset className="zone-settings-grid zone-detail-fields" disabled={busy}>
                <Field label="Тип зоны" htmlFor="zone-detail-type">
                  <Select
                    id="zone-detail-type"
                    value={editor.zoneType}
                    onChange={e => {
                      setError(undefined);
                      setEditor(prev => prev ? ({ ...prev, zoneType: e.target.value as ParkingZone['zone_type'] }) : prev);
                    }}
                  >
                    <option value="standard">{zoneTypes.standard}</option>
                    <option value="parallel">{zoneTypes.parallel}</option>
                    {selectedZone.zone_type === 'disabled' && <option value="disabled">{zoneTypes.disabled}</option>}
                  </Select>
                </Field>
                <Field label="Вместимость" htmlFor="zone-detail-capacity">
                  <Input
                    id="zone-detail-capacity"
                    type="number"
                    min={1}
                    value={editor.capacity}
                    onChange={e => {
                      setError(undefined);
                      setEditor(prev => prev ? ({ ...prev, capacity: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Цена" htmlFor="zone-detail-pay">
                  <Input
                    id="zone-detail-pay"
                    type="number"
                    min={0}
                    value={editor.pay}
                    onChange={e => {
                      setError(undefined);
                      setEditor(prev => prev ? ({ ...prev, pay: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Тип расположения" htmlFor="zone-detail-location">
                  <Select
                    id="zone-detail-location"
                    value={editor.locationType}
                    onChange={e => {
                      setError(undefined);
                      setEditor(prev => prev ? ({ ...prev, locationType: e.target.value }) : prev);
                    }}
                  >
                    <option value="">Не задан</option>
                    {ZONE_LOCATION_TYPES.map(locationType => (
                      <option key={locationType} value={locationType}>{ZONE_LOCATION_TYPE_LABELS[locationType]}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Флаги">
                  <div className="zone-flags-grid">
                    <label className="zone-flag-toggle">
                      <input
                        type="checkbox"
                        checked={editor.isActive}
                        onChange={e => {
                          setError(undefined);
                          setEditor(prev => prev ? ({ ...prev, isActive: e.target.checked }) : prev);
                        }}
                      />
                      <span className="small">Активна</span>
                    </label>
                    <label className="zone-flag-toggle">
                      <input
                        type="checkbox"
                        checked={editor.isPrivate}
                        onChange={e => {
                          setError(undefined);
                          setEditor(prev => prev ? ({ ...prev, isPrivate: e.target.checked }) : prev);
                        }}
                      />
                      <span className="small">Частная</span>
                    </label>
                    <label className="zone-flag-toggle">
                      <input
                        type="checkbox"
                        checked={editor.isAccessible}
                        onChange={e => {
                          setError(undefined);
                          setEditor(prev => prev ? ({ ...prev, isAccessible: e.target.checked }) : prev);
                        }}
                      />
                      <span className="small">Инвалидная</span>
                    </label>
                  </div>
                </Field>
              </fieldset>
            )}

            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {canEdit && <Button onClick={onSaveZone} disabled={busy || !hasEditorChanges}>
                {busy ? 'Сохранение…' : 'Сохранить зону'}
              </Button>}
              {canDelete && <Button variant="danger" onClick={onDeleteZone} disabled={busy}>Удалить зону</Button>}
            </div>
      </div>}
    </section>
  );
}
