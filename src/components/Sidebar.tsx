import { Fragment, useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/store/useStore';
import { useSessionStore } from '@/auth/sessionStore';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { isZoneQuad, zoneGeometry } from '@/geometry/zoneGeometry';
import { zoneHasEdits } from '@/geometry/zoneEdits';
import { frameVertexBounds } from '@/geometry/keyboardGeometry';
import { saveActiveFrameZone } from '@/geometry/workspaceActions';
import { confirmPendingChanges, setConfirmedHash } from '@/router/pendingChanges';
import { routeHref } from '@/router/routes';
import { parseZoneLocationType, ZONE_LOCATION_TYPES, ZONE_LOCATION_TYPE_LABELS, type ParkingZone } from '@/types';
import { GeometryHistory, VertexFields } from './GeometryControls';
import { Button, Field, Input, Select, StatusPill } from './UiKit';
import { UiIcon } from './UiIcon';

export default function Sidebar({ onFocusCanvas }: { onFocusCanvas: () => void }) {
  const { cameraId, activeZoneId, activeVertexIndex, zones, savedZones, viewMode, tool, zoneDraft, redrawZoneId, image, loading, hideOtherZones, error } = useStore(useShallow(state => ({
    cameraId: state.cameraId, activeZoneId: state.activeZoneId, activeVertexIndex: state.activeVertexIndex,
    zones: state.zones, savedZones: state.savedZones, viewMode: state.viewMode, tool: state.tool,
    zoneDraft: state.zoneDraft, redrawZoneId: state.redrawZoneId, image: state.image,
    loading: state.loading, hideOtherZones: state.hideOtherZones, error: state.error
  })));
  const state = useStore.getState();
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
  const [listCollapsed, setListCollapsed] = useState(false);

  useEffect(() => {
    if (cameraId && !useStore.getState().cameraMeta) void useStore.getState().loadCameraMeta(Number(cameraId));
    if (cameraId && !useStore.getState().zones.length && !useStore.getState().loading) void useStore.getState().loadZones();
  }, [cameraId]);

  function selectTool() {
    if (zoneDraft) state.zoneDraftClear();
    state.setTool('select');
  }

  function editTool() {
    if (!canEditZone || loading || tool === 'drawZone') return;
    state.setTool('editZone');
  }

  async function remove() {
    if (!zone || loading) return;
    if (!await feedback.confirm({ title: 'Удалить зону?', message: `Зона #${zone.id} будет удалена без возможности восстановления.`,
      confirmLabel: 'Удалить', cancelLabel: 'Отмена', tone: 'danger' })) return;
    if (await state.removeZone(zone.id)) feedback.success('Зона удалена.');
    else feedback.error(useStore.getState().error || 'Не удалось удалить зону.');
  }

  return <aside className="sidebar" id="labeler-zone-panel" aria-label="Зоны и свойства">
    <div className="row geometry-controls labeler-camera-context">
      {canViewCamera && <a href={routeHref('cameras', { cameraId, tab: 'settings' })} onClick={async event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const href = event.currentTarget.hash;
        if (await confirmPendingChanges()) setConfirmedHash(href);
      }}>Карточка камеры</a>}
      {canUpdateCamera && <Button variant="ghost" disabled={tool === 'drawZone'} onClick={() => state.setViewMode('cameraMapSelector')}>Камера на карте</Button>}
    </div>
    <section className="labeler-zone-list-panel">
    <div className="row geometry-controls labeler-zone-heading"><h3>Парковочные зоны</h3><div className="row">
      {zone && <Button type="button" variant="ghost" className="icon-button" aria-label={listCollapsed ? 'Развернуть список зон' : 'Свернуть список зон'} title={listCollapsed ? 'Развернуть список зон' : 'Свернуть список зон'} aria-expanded={!listCollapsed} onClick={() => setListCollapsed(value => !value)}><UiIcon name={listCollapsed ? 'chevron-down' : 'panel-left'} /></Button>}
      <Button variant="ghost" className="icon-button" title="Обновить зоны" aria-label="Обновить зоны" disabled={loading || tool === 'drawZone'} onClick={async () => {
      if (!await state.loadZones()) feedback.error(useStore.getState().error || 'Не удалось обновить список зон.');
    }}><UiIcon name="refresh" /></Button></div></div>
    {canCreate && <Button type="button" className="labeler-new-zone" disabled={loading || !image || tool === 'drawZone'} onClick={event => { setListCollapsed(false); state.addZone(); if (event.detail === 0) onFocusCanvas(); }}><UiIcon name="plus" /> Новая зона</Button>}
    {(!listCollapsed || !zone) && <div className="list labeler-zones">
      {!zones.length && <p className="small" role="status">{loading ? 'Загрузка зон…' : error || 'У камеры пока нет зон.'}</p>}
      {zones.map((item, index) => {
        const geometry = zoneGeometry(item);
        return <Fragment key={item.id}>{index > 0 && <hr />}
          <button type="button" className={`item${item.id === activeZoneId ? ' active' : ''}`}
          disabled={loading || tool === 'drawZone'} aria-pressed={item.id === activeZoneId} onClick={() => { state.selectZone(item.id); state.setTool(Number(item.id) < 0 ? (canCreate ? 'editZone' : 'select') : (canUpdate ? 'editZone' : 'select')); }}>
          <span className="labeler-zone-row-title">
            <strong>{Number(item.id) < 0 ? 'Новая зона' : `Зона #${item.id}`}</strong>
            <StatusPill tone={geometry.frame && geometry.map ? 'success' : 'warning'}>{geometry.frame && geometry.map ? 'Полная' : !geometry.frame ? 'Нет кадра' : 'Без карты'}</StatusPill>
          </span>
          <span className="small labeler-zone-row-meta"><span>{item.capacity} мест</span><span>{zoneHasEdits(item, savedZones) ? 'Черновик' : ''}</span></span>
        </button></Fragment>;
      })}
    </div>}
    </section>
    <div className="labeler-tools">
    <h3 className="labeler-tools-title">Инструменты разметки</h3>
    <div className="row geometry-controls" role="group" aria-label="Инструмент разметки">
      <Button variant="outline" title="Выбор зон и перемещение изображения" aria-label="Выбор зон" aria-pressed={tool === 'select'} disabled={loading} onClick={selectTool}>Выбор</Button>
      <Button variant="outline" title="Перемещение вершин выбранного контура" aria-label="Изменить вершины" aria-pressed={tool === 'editZone'} disabled={!image || !canEditZone || loading || tool === 'drawZone'} onClick={event => {
        editTool();
        if (event.detail === 0) onFocusCanvas();
      }}>Вершины</Button>
      {image && <Button variant="ghost" onClick={onFocusCanvas}>Перейти к кадру</Button>}
    </div>
    {(canCreate || canUpdate) && <GeometryHistory enabled={active} />}
    {!canCreate && !canUpdate && <p className="small" role="status">Только просмотр. Выбор зон и управление кадром доступны с клавиатуры.</p>}
    {zone && <label><input type="checkbox" checked={hideOtherZones} onChange={event => useStore.setState({ hideOtherZones: event.target.checked })} /> Скрыть остальные зоны</label>}
    <details><summary>Горячие клавиши</summary>
      <p className="small">Команды ниже работают, когда фокус на кадре.</p>
      <ul className="geometry-shortcuts"><li><kbd>PgUp/PgDn</kbd> Выбрать зону или вершину; <kbd>Home/End</kbd> — первую/последнюю</li>
        <li><kbd>N</kbd> Создать зону; <kbd>E</kbd> — редактировать выбранную</li>
        <li><kbd>↑↓←→</kbd> Перемещение курсора или вершины на 1 px; <kbd>Shift</kbd> — на 10 px</li>
        <li><kbd>Enter</kbd> Поставить новую вершину; <kbd>Esc</kbd> — отменить рисование или выйти в выбор</li>
        <li><kbd>+/−</kbd> Масштаб; в режиме выбора стрелки перемещают кадр</li>
        <li><kbd>S</kbd> Сохранить; <kbd>M</kbd> — открыть карту</li></ul>
      <p className="small">В рабочей области: <kbd>Ctrl/Cmd+Z</kbd> — отменить, <kbd>Ctrl/Cmd+Shift+Z</kbd> — повторить.</p>
    </details>
    {tool === 'drawZone' && <p className="small" role="status">{zoneDraft?.length === 4 && !isZoneQuad(zoneDraft)
      ? 'Контур должен быть выпуклым. Исправьте координаты или отмените последнюю вершину.'
      : `Укажите четыре угла контура (${zoneDraft?.length ?? 0}/4).`}</p>}
    {tool === 'editZone' && zone && !isZoneQuad(zone.image_quad) && <p className="small" role="status">Контур должен состоять из четырёх разных вершин выпуклого четырёхугольника.</p>}
    {image && ((tool === 'drawZone' && canDraw) || (tool === 'editZone' && canEditZone && zone)) && <VertexFields
      points={tool === 'drawZone' ? zoneDraft ?? [] : zone!.image_quad}
      bounds={frameVertexBounds(image.naturalWidth, image.naturalHeight)} allowAdd={tool === 'drawZone'}
      selectedIndex={activeVertexIndex} onSelect={state.selectVertex} onChange={state.setFrameVertex} disabled={loading} />}
    </div>
    {zone && <section className="labeler-zone-detail">
      <div className="row labeler-zone-heading"><h3>{Number(zone.id) < 0 ? 'Новая зона' : `Зона #${zone.id}`}</h3><Button type="button" variant="ghost" className="icon-button" title="Закрыть настройки зоны" aria-label="Закрыть настройки зоны" disabled={loading || tool === 'drawZone'} onClick={() => { state.selectZone(undefined); state.setTool('select'); useStore.setState({ hideOtherZones: false }); setListCollapsed(false); }}><UiIcon name="x" /></Button></div>
      <StatusPill tone={zoneHasEdits(zone, savedZones) ? 'warning' : 'neutral'}>{zoneHasEdits(zone, savedZones) ? 'Изменения не сохранены' : 'Сохранено'}</StatusPill>
      <ZoneProperties key={zone.id} zone={zone} disabled={!canEditZone || loading} />
      {canEditZone && <div className="labeler-action-stack">
        {tool === 'editZone' && <Button variant="ghost" disabled={loading} onClick={() => state.addZone(zone.id)}>Нарисовать контур заново</Button>}
        <Button variant="outline" disabled={loading || tool === 'drawZone'} onClick={() => state.setViewMode('zoneMapSelector')}>Геометрия на карте</Button>
        <Button aria-disabled={loading || tool === 'drawZone'} onClick={() => void saveActiveFrameZone()}>Сохранить зону</Button>
      </div>}
      {(Number(zone.id) < 0 ? canCreate : canDelete) && <Button disabled={loading || tool === 'drawZone'} variant="danger" onClick={remove}>Удалить зону</Button>}
    </section>}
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
