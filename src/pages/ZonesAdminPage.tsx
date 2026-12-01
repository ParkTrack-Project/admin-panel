import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import { zonesApi } from '@/api/zones';
import { Button, Field, Input, Select } from '@/components/UiKit';
import { useStore } from '@/store/useStore';
import { navigate, routeHref, routeQuery } from '@/router/routes';
import { confirmPendingChanges, usePendingChanges } from '@/router/pendingChanges';
import { formatZoneLocationType, parseZoneLocationType, ZONE_LOCATION_TYPES, ZONE_LOCATION_TYPE_LABELS, type ParkingZone } from '@/types';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useSessionStore } from '@/auth/sessionStore';
import { useShellPageInfo } from '@/layout/shellPageInfo';
import ZonesRegistry from './ZonesRegistry';
import ZoneCreatePage from './ZoneCreatePage';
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
  if (!dateStr) return '—';
  try {
    return new Date(dateStr).toLocaleString('ru-RU');
  } catch {
    return dateStr;
  }
}

function polygonSummary(zone: ParkingZone) {
  const imagePolygon = zone.image_polygon ?? zone.image_quad;
  const imageVertices = new Set(imagePolygon.filter(point => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map(point => `${point.x},${point.y}`)).size;
  const geoVertices = new Set(zone.points.filter(point => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    .map(point => `${point.latitude},${point.longitude}`)).size;
  return {
    imageVertices: imageVertices > 1 ? imageVertices : 0,
    geoVertices
  };
}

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
  return zoneId ? <ZoneDetails zoneId={zoneId} /> : <ZonesRegistry query={query} />;
}

function ZoneDetails({ zoneId }: { zoneId: string }) {
  const store = useStore();
  const notifySuccess = useFeedbackStore(state => state.success);
  const confirmAction = useFeedbackStore(state => state.confirm);
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const canEdit = useSessionStore(state => state.hasPermission('zones.update'));
  const canDelete = useSessionStore(state => state.hasPermission('zones.delete'));
  const [selectedZone, setSelectedZone] = useState<ParkingZone>();
  const [editor, setEditor] = useState<ZoneEditorState>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useShellPageInfo({ detail: `Зона #${zoneId}` });

  useEffect(() => {
    let current = true;
    api.getZone(zoneId).then(zone => {
      if (!current) return;
      if (currentPartnerId !== undefined && zone.partner_id !== currentPartnerId) return;
      setSelectedZone(zone);
      setEditor(zoneToEditor(zone));
    }).catch(err => {
      if (current) setError(String(err?.message || err));
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [zoneId, currentPartnerId]);

  const hasEditorChanges = Boolean(selectedZone && editor &&
    JSON.stringify(normalizeEditor(editor)) !== JSON.stringify(normalizeEditor(zoneToEditor(selectedZone))));
  usePendingChanges(hasEditorChanges);

  async function prepareZoneWorkspace(zone: ParkingZone) {
    store.setLabelerReturnRoute('zones');
    store.setCamera(String(zone.camera_id));
    store.selectZone(zone.id);
    await Promise.all([
      store.loadCameraMeta(zone.camera_id),
      store.loadZones()
    ]);
  }

  async function openZoneImageGeometry(zone: ParkingZone) {
    setError(undefined);
    try {
      await prepareZoneWorkspace(zone);
      store.setTool('editZone');
      store.setViewMode('labeler');
      navigate('labeler');
    } catch (err: any) {
      setError(`Не удалось открыть геометрию зоны: ${String(err?.message || err)}`);
    }
  }

  async function openZoneMapGeometry(zone: ParkingZone) {
    setError(undefined);
    try {
      await prepareZoneWorkspace(zone);
      store.setTool('select');
      navigate('labeler');
      window.setTimeout(() => {
        store.setViewMode('zoneMapSelector');
      }, 0);
    } catch (err: any) {
      setError(`Не удалось открыть карту зоны: ${String(err?.message || err)}`);
    }
  }

  async function onSaveZone() {
    if (!selectedZone || !editor || busy || !canEdit) return;
    const capacity = Number(editor.capacity);
    const pay = Number(editor.pay);
    if (!editor.capacity.trim() || !Number.isSafeInteger(capacity) || capacity < 1) {
      setError('Вместимость зоны должна быть целым числом не меньше 1.');
      return;
    }
    if (!editor.pay.trim() || !Number.isSafeInteger(pay) || pay < 0) {
      setError('Цена зоны должна быть целым неотрицательным числом.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const updated = await zonesApi.update(selectedZone.id, {
        zone_type: editor.zoneType,
        capacity,
        pay,
        location_type: parseZoneLocationType(editor.locationType),
        is_active: editor.isActive,
        is_private: editor.isPrivate,
        is_accessible: editor.isAccessible
      });
      setSelectedZone(updated);
      setEditor(zoneToEditor(updated));
      notifySuccess('Настройки зоны сохранены.');
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  }

  async function onDeleteZone() {
    if (!selectedZone || busy || !canDelete) return;
    if (!await confirmAction({
      title: 'Удалить зону?',
      message: `Зона #${selectedZone.id} будет удалена. Это действие нельзя отменить.`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    })) return;
    setBusy(true);
    try {
      await api.deleteZone(selectedZone.id);
      notifySuccess(`Зона #${selectedZone.id} удалена.`);
      navigate('zones');
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="empty-state">Загрузка зоны…</div>;
  return (
    <section className="page-stack">
      <div><a href={routeHref('zones')} onClick={async event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        if (await confirmPendingChanges()) navigate('zones');
      }}>← К списку зон</a></div>
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="section-panel zone-detail-panel">
        {selectedZone ? (
          <>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h2 style={{ margin: 0 }}>Зона #{selectedZone.id}</h2>
                <div className="small">Камера: {selectedZone.camera_id}</div>
              </div>
              <span className={`status-pill ${selectedZone.is_active === false ? 'paused' : 'active'}`}>
                {selectedZone.is_active === false ? 'Неактивна' : 'Активна'}
              </span>
            </div>

            <div className="details-grid zone-details-grid">
              <div className="detail-card">
                <div className="metric-label">Тип</div>
                <div className="detail-value">{selectedZone.zone_type}</div>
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
                <div className="metric-label">Confidence</div>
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
              <div className="small">Вершины на изображении: {polygonSummary(selectedZone).imageVertices}</div>
              <div className="small">Вершины на карте: {polygonSummary(selectedZone).geoVertices}</div>
              <div className="small">Создано: {formatDate(selectedZone.created_at)}</div>
              <div className="small">Обновлено: {formatDate(selectedZone.updated_at)}</div>
              <div className="small">Данные занятости: {formatDate(selectedZone.occupancy_updated_at)}</div>
            </div>

            {canEdit && <div className="zone-geometry-actions">
              <Button onClick={() => openZoneImageGeometry(selectedZone)}>
                Редактировать полигон
              </Button>
              <Button variant="ghost" onClick={() => openZoneMapGeometry(selectedZone)}>
                Геометрия на карте
              </Button>
            </div>}

            {canEdit && editor && (
              <div className="zone-settings-grid">
                <Field label="Тип зоны">
                  <Select
                    value={editor.zoneType}
                    onChange={e => {
                      setError(undefined);
                      setEditor(prev => prev ? ({ ...prev, zoneType: e.target.value as ParkingZone['zone_type'] }) : prev);
                    }}
                  >
                    <option value="standard">standard</option>
                    <option value="parallel">parallel</option>
                    <option value="disabled">disabled</option>
                  </Select>
                </Field>
                <Field label="Вместимость">
                  <Input
                    type="number"
                    min={1}
                    value={editor.capacity}
                    onChange={e => {
                      setError(undefined);
                      setEditor(prev => prev ? ({ ...prev, capacity: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Цена">
                  <Input
                    type="number"
                    min={0}
                    value={editor.pay}
                    onChange={e => {
                      setError(undefined);
                      setEditor(prev => prev ? ({ ...prev, pay: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Тип расположения">
                  <Select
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
              </div>
            )}

            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {canEdit && <Button onClick={onSaveZone} disabled={busy || !hasEditorChanges}>
                {busy ? 'Сохранение…' : 'Сохранить зону'}
              </Button>}
              {canDelete && <Button variant="danger" onClick={onDeleteZone} disabled={busy}>Удалить зону</Button>}
            </div>
          </>
        ) : (
          <div className="empty-state">Зона не найдена.</div>
        )}
      </div>
    </section>
  );
}
