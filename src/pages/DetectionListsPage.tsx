import { useEffect, useRef, useState } from 'react';
import { collections, type DetectionList } from '@/api/detectionCollections';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, DataState, Input, Select, Textarea } from '@/components/UiKit';
import { collectionError, useCursorRows } from '@/components/useCursorRows';
import DetectionResultReview, { canonicalId } from '@/components/DetectionResultReview';
import DetectionExports from '@/components/DetectionExports';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { routeHref } from '@/router/routes';

export default function DetectionListsPage({ listId }: { listId?: number }) {
  return listId ? <ListDetails key={listId} id={listId} /> : <ListRegistry />;
}

function ListRegistry() {
  const [search, setSearch] = useState('');
  const lists = useCursorRows(search, (cursor, signal) => collections.lists({ cursor, search: search.trim() }, signal));
  return <section className="page-stack">
    <h1>Мои списки</h1>
    <ListForm onSave={collections.create} onSaved={item => { window.location.hash = routeHref('detection-lists', { listId: String(item.list_id) }); }} />
    <Input aria-label="Поиск списков" placeholder="Найти список" value={search} onChange={event => setSearch(event.target.value)} />
    {lists.rows.map(item => <article className="section-panel" key={item.list_id}>
      <a href={routeHref('detection-lists', { listId: String(item.list_id) })}>{item.name}</a>
      <p>{item.items_count} распознаваний</p>{item.description && <p>{item.description}</p>}
    </article>)}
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
  return <details><summary>{record ? 'Редактировать список' : 'Создать список'}</summary>
    <form className="section-panel page-stack" onSubmit={async event => {
      event.preventDefault();
      if (pending.current || !name.trim()) return;
      pending.current = true;
      setSaving(true);
      setError(undefined);
      try { onSaved(await onSave({ name: name.trim(), description: description.trim() || null })); }
      catch (err) { setError(collectionError(err)); }
      finally { pending.current = false; setSaving(false); }
    }}>
      <Input value={name} onChange={event => setName(event.target.value)} required maxLength={100} aria-label="Название" placeholder="Название" />
      <Textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={2000} aria-label="Описание" placeholder="Описание" />
      {error && <DataState tone="error">{error}</DataState>}
      <Button disabled={!name.trim() || saving}>{record ? 'Сохранить' : 'Создать'}</Button>
    </form>
  </details>;
}

function ListDetails({ id }: { id: number }) {
  const [record, setRecord] = useState<DetectionList>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [camera, setCamera] = useState('');
  const [order, setOrder] = useState('added_at:desc');
  const [active, setActive] = useState<string>();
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
  useEffect(() => setActive(undefined), [camera, order, partner]);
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
        window.location.hash = routeHref('detection-lists');
        return;
      }
      if (action === 'cleanup') feedback.success(`Удалено записей: ${(await collections.cleanup(id)).removed_count}`);
      else if (run !== undefined) await collections.removeItem(id, run);
      setActive(undefined);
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
    {back}<h1>{record.name}</h1>{record.description && <p>{record.description}</p>}
    <ListForm record={record} onSave={body => collections.edit(id, body)} onSaved={setRecord} />
    <div className="analytics-review-controls">
      <Button variant="danger" disabled={busy} onClick={() => void act('delete')}>Удалить список</Button>
      <Button variant="outline" disabled={busy} onClick={() => void act('cleanup')}>Очистить недоступные записи</Button>
    </div>
    {error && <DataState tone="error">{error}</DataState>}
    <div className="analytics-filter-fields">
      <Input type="number" min={1} aria-label="ID камеры" placeholder="ID камеры" value={camera} onChange={event => setCamera(event.target.value)} />
      <Select value={order} aria-label="Сортировка" onChange={event => setOrder(event.target.value)}>
        <option value="added_at:desc">Недавно добавленные</option><option value="added_at:asc">Сначала добавленные</option>
        <option value="observed_at:desc">Новые распознавания</option><option value="observed_at:asc">Старые распознавания</option>
      </Select>
    </div>
    {active ? <DetectionResultReview runs={items.rows.map(row => row.detection)} active={active} onChange={setActive}
      more={items.cursor ? items.more : undefined} extra={<Button variant="danger" disabled={busy} onClick={() => void act('remove', Number(active))}>Удалить из списка</Button>} />
      : <div className="registry-table-scroll"><table className="registry-table">
        <thead><tr><th scope="col">Распознавание</th><th scope="col">Камера</th><th scope="col">Время распознавания</th><th scope="col">Добавлено</th></tr></thead>
        <tbody>{items.rows.map(row => <tr key={row.detection_run_id}>
          <th scope="row"><Button variant="ghost" onClick={() => setActive(canonicalId(row.detection))}>#{row.detection_run_id}</Button></th>
          <td>#{row.detection.camera_id}</td><td>{collectionDate(row.detection.started_at)}</td><td>{collectionDate(row.added_at)}</td>
        </tr>)}</tbody>
      </table></div>}
    <CursorStatus state={items} empty={camera ? 'В списке нет распознаваний с этой камеры.' : 'Нет доступных распознаваний.'} />
    <DetectionExports listId={id} itemCount={record.items_count} />
  </section>;
}

export function collectionDate(value?: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('ru-RU') : '—';
}

export function CursorStatus({ state, empty }: {
  state: { loading: boolean; rows: unknown[]; error?: string; cursor?: string; more: () => void; refresh: () => void }; empty: string;
}) {
  return <>
    {state.loading && <DataState tone="loading">Загрузка…</DataState>}
    {state.error && <DataState tone="error">{state.error} <Button variant="ghost" onClick={state.cursor ? state.more : state.refresh}>Повторить</Button></DataState>}
    {!state.loading && !state.error && !state.rows.length && <DataState tone="empty">{empty}</DataState>}
    {state.cursor && !state.error && <Button variant="outline" disabled={state.loading} onClick={state.more}>Загрузить ещё</Button>}
  </>;
}
