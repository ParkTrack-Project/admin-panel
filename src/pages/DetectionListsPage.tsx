import { searchId } from '@/searchId';
import { ApiRequestError } from '@/api/http';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { collections, pages, type DetectionList, type ListItem } from '@/api/detectionCollections';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, DataState, Input, Select, Textarea } from '@/components/UiKit';
import { collectionError, useCursorRows } from '@/components/useCursorRows';
import { canonicalId } from '@/api/detectionHistory';
import { collectionDate, CursorStatus, useDetectionCameraNames } from '@/components/DetectionRegistrySupport';
import DetectionExports from '@/components/DetectionExports';
import DetectionSelectionActions from '@/components/DetectionSelectionActions';
import { confirmPendingChanges, setConfirmedHash, usePendingChanges } from '@/router/pendingChanges';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { routeHref } from '@/router/routes';
import { AdminRegistry, useRegistryPreference } from '@/components/AdminRegistry';
import { UiIcon } from '@/components/UiIcon';

const DetectionResultReview = lazy(() => import('@/components/DetectionResultReview'));

export default function DetectionListsPage({ listId }: { listId?: number }) {
  return listId ? <ListDetails key={listId} id={listId} /> : <ListRegistry />;
}

function ListRegistry() {
  const [search, setSearch] = useRegistryPreference<string>('detection-lists', 'search', '');
  const [sort, setSort] = useRegistryPreference<string>('detection-lists', 'sort', 'desc');
  const [creating, setCreating] = useState(false);
  const lists = useCursorRows<DetectionList>(JSON.stringify([search, sort]), async (cursor, signal) => {
    const id = searchId(search);
    if (id !== undefined) {
      try {
        return { items: [await collections.get(id, signal)] };
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 404) return { items: [] };
        throw error;
      }
    }
    if (sort === 'id' || sort === 'id-desc') {
      const items = await pages(next => collections.lists({ cursor: next, search: search.trim() }, signal), signal);
      return { items: items.sort((a, b) => (sort === 'id' ? 1 : -1) * (a.list_id - b.list_id)) };
    }
    return collections.lists({ cursor, search: search.trim(), sort }, signal);
  });
  return <section className="page-stack">
    <div className="page-heading"><div><h1>Мои списки</h1><p>Личные подборки распознаваний</p></div><Button onClick={async () => {
      if (!creating || await confirmPendingChanges()) setCreating(!creating);
    }} aria-expanded={creating}><UiIcon name={creating ? 'x' : 'plus'} /> {creating ? 'Закрыть' : 'Новый список'}</Button></div>
    {creating && <ListForm onSave={collections.create} onSaved={item => setConfirmedHash(routeHref('detection-lists', { listId: String(item.list_id) }))} />}
    <div className="registry-toolbar"><label className="registry-search"><UiIcon name="search" /><Input aria-label="Поиск списков" placeholder="Название или ID списка" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <Select aria-label="Порядок списков" value={sort} onChange={event => setSort(event.target.value)}><option value="desc">Недавно обновлённые</option><option value="asc">Давно обновлённые</option>
        <option value="id">По ID ↑</option><option value="id-desc">По ID ↓</option></Select></div>
    <AdminRegistry<DetectionList> registry="detection-lists-table" label="Мои списки" rows={lists.rows} identify={row => row.list_id}
      filterKey={JSON.stringify([search, sort])} loading={lists.loading} error={lists.error} more={lists.cursor ? lists.more : undefined}
      empty={search ? 'Списки не найдены.' : 'У вас пока нет списков.'}
      columns={[
        { key: 'name', label: 'Название', value: row => <a href={routeHref('detection-lists', { listId: String(row.list_id) })}>{row.name}</a> },
        { key: 'id', label: 'ID', value: row => '#' + row.list_id },
        { key: 'desc', label: 'Описание', value: row => row.description || '—' },
        { key: 'count', label: 'Распознаваний', value: row => row.items_count }
      ]} />
    <CursorStatus state={lists} empty={search ? 'Списки не найдены.' : 'У вас пока нет списков.'} />
  </section>;
}
function ListForm({ record, onSave, onSaved }: {
  record?: DetectionList;
  onSave: (body: { name: string; description: string | null }) => Promise<DetectionList>;
  onSaved: (record: DetectionList) => void;
}) {
  const [name, setName] = useState(record?.name ?? '');
  const [description, setDescription] = useState(record?.description ?? '');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [saved, setSaved] = useState({ name: record?.name ?? '', description: record?.description ?? '' });
  usePendingChanges(!saving && (name !== saved.name || description !== saved.description));
  const form = <form className="section-panel page-stack" onSubmit={async event => {
      event.preventDefault();
      if (pending.current || !name.trim()) return;
      pending.current = true;
      setSaving(true);
      setError(undefined);
      try {
        const result = await onSave({ name: name.trim(), description: description.trim() || null });
        setSaved({ name: result.name, description: result.description ?? '' });
        setName(result.name);
        setDescription(result.description ?? '');
        onSaved(result);
      }
      catch (err) { setError(collectionError(err)); }
      finally { pending.current = false; setSaving(false); }
    }}>
      <Input value={name} onChange={event => setName(event.target.value)} required maxLength={100} aria-label="Название" placeholder="Название" />
      <Textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={2000} aria-label="Описание" placeholder="Описание" />
      {error && <DataState tone="error">{error}</DataState>}
      <Button type="submit" disabled={!name.trim() || saving}>{record ? 'Сохранить' : 'Создать'}</Button>
    </form>;
  return record ? <details className="list-edit-disclosure"><summary className="button outline">Редактировать список <UiIcon name="chevron-down" /></summary>{form}</details> : form;
}

function ListDetails({ id }: { id: number }) {
  const [record, setRecord] = useState<DetectionList>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [camera, setCamera] = useRegistryPreference<string>(`detection-list.${id}`, 'camera', '');
  const [order, setOrder] = useRegistryPreference<string>(`detection-list.${id}`, 'order', 'added_at:desc');
  const cameraNames = useDetectionCameraNames();
  const [active, setActive] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const partner = useSessionStore(state => state.currentPartnerId);
  const [sort_by, sort] = order.split(':');
  const items = useCursorRows(JSON.stringify([id, camera, order, partner]), (cursor, signal) =>
    collections.items(id, { cursor, camera_id: camera ? Number(camera) : undefined, sort_by, sort }, signal));
  const feedback = useFeedbackStore.getState();
  useEffect(() => {
    const controller = new AbortController();
    collections.get(id, controller.signal).then(result => { if (!controller.signal.aborted) setRecord(result); }).catch(err => {
      if (!controller.signal.aborted) setError(collectionError(err));
    });
    return () => controller.abort();
  }, [id, retry, partner]);
  useEffect(() => { setActive(undefined); setSelected(new Set()); }, [camera, order, partner]);
  const runs = items.rows.map(row => row.detection);
  function toggle(id: string) {
    setSelected(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  async function act(action: 'delete' | 'cleanup' | 'remove', run?: number) {
    if (pending.current) return;
    pending.current = true;
    try {
      if (!await feedback.confirm({ title: action === 'delete' ? 'Удалить список?' : action === 'cleanup' ? 'Удалить недоступные записи?' : 'Удалить запись из списка?',
        message: 'Это действие нельзя отменить.', confirmLabel: 'Удалить', cancelLabel: 'Отмена', tone: 'danger' })) return;
      setBusy(true);
      setError(undefined);
      if (action === 'delete') {
        await collections.remove(id);
        setConfirmedHash(routeHref('detection-lists'));
        return;
      }
      if (action === 'cleanup') feedback.success(`Удалено записей: ${(await collections.cleanup(id)).removed_count}`);
      else if (run !== undefined) await collections.removeItem(id, run);
      setActive(undefined);
      setSelected(new Set());
      items.refresh();
      setRetry(value => value + 1);
    } catch (err) { setError(collectionError(err)); }
    finally { pending.current = false; setBusy(false); }
  }
  const back = <a href={routeHref('detection-lists')}>← Мои списки</a>;
  if (!record) return <section>{back}{error ? <DataState tone="error">{error} <Button variant="ghost" onClick={() => {
    setError(undefined); setRetry(value => value + 1);
  }}>Повторить</Button></DataState> : <DataState tone="loading">Загрузка списка…</DataState>}</section>;
  return <section className="page-stack">
    <div className="list-detail-back">{back}</div>
    <div className="page-heading"><div><h1>{record.name}</h1><span className="small">#{record.list_id}</span>{record.description && <p>{record.description}</p>}
      <p>{record.items_count} распознаваний в списке</p></div>
      <Button onClick={() => {
        const exports = document.getElementById('list-exports');
        exports?.scrollIntoView({ block: 'start' }); exports?.focus({ preventScroll: true });
      }}><UiIcon name="download" /> Экспорт ZIP</Button>
    </div>
    <ListForm record={record} onSave={body => collections.edit(id, body)} onSaved={setRecord} />
    <div className="analytics-review-controls">
      <Button variant="danger" disabled={busy} onClick={() => void act('delete')}>Удалить список</Button>
      <Button variant="outline" disabled={busy} onClick={() => void act('cleanup')}>Очистить недоступные записи</Button>
    </div>
    {error && <DataState tone="error">{error}</DataState>}
    <div className="analytics-filter-fields">
      {cameraNames.size ? <Select aria-label="Камера" value={camera} onChange={async event => {
        const value = event.target.value; if (await confirmPendingChanges()) setCamera(value);
      }}><option value="">Все камеры</option>
        {camera && !cameraNames.has(Number(camera)) && <option value={camera}>Камера #{camera}</option>}
        {[...cameraNames].sort((a, b) => a[1].localeCompare(b[1], 'ru', { numeric: true })).map(([id, title]) => <option key={id} value={id}>{title} · #{id}</option>)}
      </Select> : <Input type="number" min={1} max={2147483647} aria-label="ID камеры" placeholder="ID камеры" value={camera} onChange={async event => {
        const value = event.target.value;
        if (value && (!Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 2147483647)) return;
        if (await confirmPendingChanges()) setCamera(value);
      }} />}
      <Select value={order} aria-label="Сортировка" onChange={async event => { const value = event.target.value; if (await confirmPendingChanges()) setOrder(value); }}>
        <option value="added_at:desc">Недавно добавленные</option><option value="added_at:asc">Сначала добавленные</option>
        <option value="observed_at:desc">Новые распознавания</option><option value="observed_at:asc">Старые распознавания</option>
      </Select>
    </div>
    <DetectionSelectionActions runs={runs.filter(run => selected.has(canonicalId(run)))} onClear={() => setSelected(new Set())} onRemove={toggle} />
    {active && runs.some(run => canonicalId(run) === active) ? <Suspense fallback={<DataState tone="loading">Загрузка просмотра…</DataState>}><DetectionResultReview runs={runs} active={active} onChange={setActive}
      more={items.cursor ? items.more : undefined} loading={items.loading} error={items.error} selected={selected} onToggle={toggle}
      extra={<Button variant="danger" disabled={busy} onClick={() => void act('remove', Number(active))}>Удалить из списка</Button>} /></Suspense>
      : <AdminRegistry<ListItem> registry={`detection-list-items.${id}`} label="Распознавания списка" rows={items.rows}
        filterKey={JSON.stringify([camera, order])} loading={items.loading} error={items.error} more={items.cursor ? items.more : undefined}
        empty={camera ? 'В списке нет распознаваний с этой камеры.' : 'Нет доступных распознаваний.'}
        identify={row => row.detection_run_id} open={run => setActive(String(run))}
        selection={{
          ids: new Set(items.rows.filter(row => selected.has(canonicalId(row.detection))).map(row => row.detection_run_id)),
          onToggle: run => toggle(String(run)),
          onSelectAll: checked => setSelected(checked ? new Set(runs.map(canonicalId)) : new Set())
        }}
        columns={[
          { key: 'run', label: 'Распознавание', value: row => `#${row.detection_run_id}` },
          { key: 'camera', label: 'Камера', value: row => (cameraNames.get(row.detection.camera_id) ?? 'Камера') + ' · #' + row.detection.camera_id },
          { key: 'observed', label: 'Время распознавания', value: row => collectionDate(row.detection.started_at) },
          { key: 'added', label: 'Добавлено', value: row => collectionDate(row.added_at) }
        ]} />}
    {(items.error || (!active && items.cursor)) && <CursorStatus state={items} empty={camera ? 'В списке нет распознаваний с этой камеры.' : 'Нет доступных распознаваний.'} />}
    <DetectionExports listId={id} itemCount={record.items_count} />
  </section>;
}
