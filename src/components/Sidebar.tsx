import { useEffect } from 'react';
import { useStore } from '@/store/useStore';
import { useSessionStore } from '@/auth/sessionStore';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { isZoneQuad, zoneGeometry } from '@/geometry/zoneGeometry';
import { zoneHasEdits } from '@/geometry/zoneEdits';
import { confirmPendingChanges, setConfirmedHash } from '@/router/pendingChanges';
import { routeHref } from '@/router/routes';
import { parseZoneLocationType, ZONE_LOCATION_TYPES, ZONE_LOCATION_TYPE_LABELS, type ParkingZone } from '@/types';
import { GeometryHistory, VertexFields } from './GeometryControls';
import { Button, Field, Input, Select } from './UiKit';

export default function Sidebar() {
  const state = useStore();
  const { cameraId, cameraMeta, activeZoneId, zones, savedZones, viewMode, tool, zoneDraft, redrawZoneId, image, loading } = state;
  const zone = zones.find(item => item.id === activeZoneId);
  const canCreate = useSessionStore(session => session.hasPermission('zones.create'));
  const canUpdate = useSessionStore(session => session.hasPermission('zones.update'));
  const canDelete = useSessionStore(session => session.hasPermission('zones.delete'));
  const canViewCamera = useSessionStore(session => session.hasPermission('cameras.view'));
  const canUpdateCamera = useSessionStore(session => session.hasPermission('cameras.update'));
  const canEditZone = Boolean(zone && (Number(zone.id) < 0 ? canCreate : canUpdate));
  const canDraw = redrawZoneId === undefined || Number(redrawZoneId) < 0 ? canCreate : canUpdate;
  const feedback = useFeedbackStore.getState();
  const active = viewMode === 'labeler';

  useEffect(() => {
    if (cameraId && !useStore.getState().cameraMeta) void useStore.getState().loadCameraMeta(Number(cameraId));
    if (cameraId && !useStore.getState().zones.length && !useStore.getState().loading) void useStore.getState().loadZones();
  }, [cameraId]);

  function selectTool() {
    if (zoneDraft) state.zoneDraftClear();
    state.setTool('select');
  }

  function editTool() {
    if (!canEditZone || loading) return;
    if (zoneDraft) state.zoneDraftClear();
    state.setTool('editZone');
  }

  async function save() {
    if (!zone || !canEditZone || loading) return;
    if (await state.saveZone(zone.id)) feedback.success('Зона сохранена.');
    else feedback.error(useStore.getState().error || 'Не удалось сохранить зону.');
  }

  async function remove() {
    if (!zone || loading) return;
    if (!await feedback.confirm({ title: 'Удалить зону?', message: `Зона #${zone.id} будет удалена без возможности восстановления.`,
      confirmLabel: 'Удалить', cancelLabel: 'Отмена', tone: 'danger' })) return;
    if (await state.removeZone(zone.id)) feedback.success('Зона удалена.');
    else feedback.error(useStore.getState().error || 'Не удалось удалить зону.');
  }

  useEffect(() => {
    if (!active) return;
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat
        || useFeedbackStore.getState().confirmDialog
        || (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable=true]'))) return;
      const actions: Record<string, () => void> = {
        n: () => { if (canCreate) state.addZone(); }, e: editTool, escape: selectTool,
        s: () => void save(), m: () => { if (canEditZone && !loading) state.setViewMode('zoneMapSelector'); }
      };
      const action = actions[event.key.toLowerCase()];
      if (!action) return;
      event.preventDefault();
      action();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return <aside className="sidebar" id="labeler-zone-panel" aria-label="Зоны и свойства">
    <div className="row geometry-controls">
      <strong>{cameraMeta?.title || `Камера #${cameraId}`}</strong>
      {canViewCamera && <a href={routeHref('cameras', { cameraId, tab: 'settings' })} onClick={async event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const href = event.currentTarget.hash;
        if (await confirmPendingChanges()) setConfirmedHash(href);
      }}>Карточка камеры</a>}
      {canUpdateCamera && <Button variant="ghost" onClick={() => state.setViewMode('cameraMapSelector')}>Камера на карте</Button>}
    </div>
    <div className="row geometry-controls" role="group" aria-label="Инструмент разметки">
      <Button variant="outline" aria-pressed={tool === 'select'} onClick={selectTool}>Выбрать</Button>
      <Button variant="outline" aria-pressed={tool === 'drawZone'} disabled={!canCreate || loading} onClick={() => state.addZone()}>Создать</Button>
      <Button variant="outline" aria-pressed={tool === 'editZone'} disabled={!canEditZone || loading} onClick={editTool}>Редактировать</Button>
    </div>
    {(canCreate || canUpdate) && <GeometryHistory enabled={active} />}
    <label><input type="checkbox" checked={state.hideOtherZones} onChange={event => useStore.setState({ hideOtherZones: event.target.checked })} /> Скрыть остальные зоны</label>
    <details><summary>Горячие клавиши</summary>
      <ul className="geometry-shortcuts"><li><kbd>N</kbd> Создать зону</li><li><kbd>E</kbd> Редактировать</li>
        <li><kbd>Esc</kbd> Выбор или отмена рисования</li><li><kbd>S</kbd> Сохранить</li><li><kbd>M</kbd> Открыть карту</li>
        <li><kbd>Ctrl/Cmd+Z</kbd> Отменить</li><li><kbd>Ctrl/Cmd+Shift+Z</kbd> Повторить</li></ul>
    </details>
    {tool === 'drawZone' && <p className="small" role="status">{zoneDraft?.length === 4 && !isZoneQuad(zoneDraft)
      ? 'Контур должен быть выпуклым. Исправьте координаты или отмените последнюю вершину.'
      : `Укажите четыре угла контура (${zoneDraft?.length ?? 0}/4).`}</p>}
    {image && !loading && ((tool === 'drawZone' && canDraw) || (tool === 'editZone' && canEditZone && zone)) && <VertexFields
      points={tool === 'drawZone' ? zoneDraft ?? [] : zone!.image_quad}
      bounds={{ x: image.naturalWidth - 1, y: image.naturalHeight - 1 }}
      onChange={(index, point) => {
        if (tool === 'drawZone' && index === zoneDraft?.length) return state.zoneDraftAddPoint(point);
        state.recordGeometryEdit();
        if (tool === 'drawZone') {
          useStore.setState({ zoneDraft: zoneDraft?.map((value, i) => i === index ? point : value) });
          state.createZoneFromDraft();
        } else if (zone) state.updateZone(zone.id, { image_quad: zone.image_quad.map((value, i) => i === index ? point : value) as typeof zone.image_quad });
      }} />}
    <div className="row geometry-controls"><h3>Зоны</h3><Button variant="ghost" disabled={loading} onClick={async () => {
      if (!await state.loadZones()) feedback.error(useStore.getState().error || 'Не удалось обновить список зон.');
    }}>Обновить</Button></div>
    <div className="list labeler-zones">
      {!zones.length && <p className="small" role="status">{loading ? 'Загрузка зон…' : state.error || 'У камеры пока нет зон.'}</p>}
      {zones.map(item => {
        const geometry = zoneGeometry(item);
        return <button key={item.id} type="button" className={`item${item.id === activeZoneId ? ' active' : ''}`}
          aria-pressed={item.id === activeZoneId} onClick={() => state.selectZone(item.id)}>
          <strong>{Number(item.id) < 0 ? 'Новая зона' : `Зона #${item.id}`}</strong>
          <span className="small">{geometry.frame ? 'Кадр ✓' : 'Нет контура на кадре'} · {geometry.map ? 'Карта ✓' : 'Нет контура на карте'}</span>
          {zoneHasEdits(item, savedZones) && <span className="small">Черновик</span>}
        </button>;
      })}
    </div>
    {zone && <>
      <ZoneProperties key={zone.id} zone={zone} disabled={!canEditZone || loading} />
      {canEditZone && <div className="labeler-action-stack">
        {tool === 'editZone' && <Button variant="ghost" disabled={loading} onClick={() => state.addZone(zone.id)}>Нарисовать контур заново</Button>}
        <Button variant="outline" disabled={loading} onClick={() => state.setViewMode('zoneMapSelector')}>Геометрия на карте</Button>
        <Button disabled={loading} onClick={save}>Сохранить зону</Button>
      </div>}
      {(Number(zone.id) < 0 ? canCreate : canDelete) && <Button disabled={loading} variant="danger" onClick={remove}>Удалить зону</Button>}
    </>}
  </aside>;
}

function ZoneProperties({ zone, disabled }: { zone: ParkingZone; disabled: boolean }) {
  const update = useStore(state => state.updateZone);
  const flags = [['is_active', 'Активна'], ['is_private', 'Частная'], ['is_accessible', 'Для людей с инвалидностью']] as const;
  return <fieldset className="labeler-zone-fields" disabled={disabled}>
    <legend>Свойства зоны</legend>
    <Field label="Тип зоны" htmlFor="labeler-zone-type"><Select id="labeler-zone-type" value={zone.zone_type}
      onChange={event => update(zone.id, { zone_type: event.target.value as ParkingZone['zone_type'] })}>
      <option value="standard">Стандартная</option><option value="parallel">Параллельная</option>
      {zone.zone_type === 'disabled' && <option value="disabled">Для людей с инвалидностью</option>}
    </Select></Field>
    <Field label="Вместимость" htmlFor="labeler-zone-capacity"><Input id="labeler-zone-capacity" type="number" min={1}
      value={Number.isFinite(zone.capacity) ? zone.capacity : ''} onChange={event => update(zone.id, { capacity: event.target.valueAsNumber })} /></Field>
    <Field label="Цена" htmlFor="labeler-zone-price"><Input id="labeler-zone-price" type="number" min={0}
      value={Number.isFinite(zone.pay) ? zone.pay : ''} onChange={event => update(zone.id, { pay: event.target.valueAsNumber })} /></Field>
    <Field label="Расположение" htmlFor="labeler-zone-location"><Select id="labeler-zone-location" value={zone.location_type ?? ''}
      onChange={event => update(zone.id, { location_type: parseZoneLocationType(event.target.value) })}>
      <option value="">Не задано</option>
      {ZONE_LOCATION_TYPES.map(type => <option key={type} value={type}>{ZONE_LOCATION_TYPE_LABELS[type].split(' - ')[1]}</option>)}
    </Select></Field>
    {flags.map(([key, label]) => <label key={key}><input type="checkbox" checked={key === 'is_active' ? zone[key] !== false : zone[key] === true}
      onChange={event => update(zone.id, { [key]: event.target.checked })} /> {label}</label>)}
  </fieldset>;
}
