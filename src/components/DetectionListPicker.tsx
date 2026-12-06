import { useEffect, useMemo, useRef, useState } from 'react';
import { addDetectionListBatches, collections } from '@/api/detectionCollections';
import { contextReadSignal } from '@/api/http';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { Button, Input, Textarea } from './UiKit';
import { collectionError, useCursorRows } from './useCursorRows';

export default function DetectionListPicker({ ids }: { ids: Array<number | string> }) {
  const runs = [...new Set(ids.map(Number))].filter(id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647);
  const key = runs.join(',');
  const dialog = useRef<HTMLDialogElement>(null);
  const opening = useRef(0);
  const [opened, setOpened] = useState(false);
  function closeForCurrentOpening() {
    const current = opening.current;
    return () => {
      if (opening.current === current && dialog.current?.open) dialog.current.close();
    };
  }
  return <>
    <Button variant="outline" disabled={!runs.length} onClick={() => {
      dialog.current?.showModal();
      opening.current += 1;
      setOpened(true);
    }}>В мои списки{runs.length > 1 ? ` (${runs.length})` : ''}</Button>
    <dialog className="detection-list-picker" ref={dialog} aria-label="Добавить в мои списки"
      onClose={() => { if (!dialog.current?.open) setOpened(false); }}
      onCancel={event => { if (dialog.current?.querySelector('[data-saving="true"]')) event.preventDefault(); }}>
      {opened && <Picker key={key} runKey={key} closeForCurrentOpening={closeForCurrentOpening} />}
    </dialog>
  </>;
}

function Picker({ runKey, closeForCurrentOpening }: { runKey: string; closeForCurrentOpening: () => () => void }) {
  const runs = useMemo(() => runKey ? runKey.split(',').map(Number) : [], [runKey]);
  const lists = useCursorRows('picker', (cursor, signal) => collections.lists({ cursor }, signal));
  const [selected, setSelected] = useState<number[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string>();
  const [failedRuns, setFailedRuns] = useState<Record<number, number[]>>({});
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const listKey = lists.rows.map(item => item.list_id).join(',');
  useEffect(() => {
    const controller = new AbortController();
    const ids = new Set(listKey.split(',').filter(Boolean).map(Number));
    setChecking(true);
    async function check() {
      const next: Record<number, number> = {};
      for (const run of runs) {
        let cursor: string | undefined;
        do {
          const page = await collections.lists({ detection_run_id: run, cursor }, controller.signal);
          for (const list of page.items) if (ids.has(list.list_id)) next[list.list_id] = (next[list.list_id] ?? 0) + 1;
          cursor = page.next_cursor ?? undefined;
        } while (cursor);
      }
      if (!controller.signal.aborted) setCounts(next);
    }
    void (ids.size ? check() : Promise.resolve()).catch(err => {
      if (!controller.signal.aborted) setError(collectionError(err));
    }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [listKey, runs]);
  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || !runs.length || (!selected.length && !name.trim())) return;
    const close = closeForCurrentOpening();
    const signal = contextReadSignal();
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const destinations = [...selected];
      if (name.trim()) {
        const list = await collections.create({ name: name.trim(), description: description.trim() || null });
        signal.throwIfAborted();
        destinations.push(list.list_id);
        setName('');
        setDescription('');
        setSelected(destinations);
      }
      signal.throwIfAborted();
      const results = await Promise.all(destinations.map(id => addDetectionListBatches(id, failedRuns[id] ?? runs, signal)));
      signal.throwIfAborted();
      const failed = destinations.filter((_, index) => results[index].failed.length > 0);
      setFailedRuns(previous => {
        const next = { ...previous };
        for (const [index, id] of destinations.entries()) {
          if (results[index].failed.length) next[id] = results[index].failed;
          else delete next[id];
        }
        return next;
      });
      if (failed.length) {
        setSelected(failed);
        const first = results.find(result => result.failed.length)!;
        setError(`${collectionError(first.error)} Не добавлено: ${results.reduce((total, result) => total + result.failed.length, 0)}.`);
        lists.refresh();
        return;
      }
      useFeedbackStore.getState().success('Распознавания добавлены в списки.');
      setSelected([]);
      lists.refresh();
      close();
    } catch (err) { setError(collectionError(err)); }
    finally { busy.current = false; setSaving(false); }
  }
  return <form className="page-stack" data-saving={saving} onSubmit={add}>
    <h2>Добавить в мои списки</h2>
    {lists.loading && <p role="status">Загрузка списков…</p>}
    {checking && !!lists.rows.length && <p role="status">Проверяем, в какие списки входят выбранные распознавания…</p>}
    {(error || lists.error) && <p role="alert">{error ?? lists.error}</p>}
    {lists.error && <Button type="button" variant="ghost" onClick={lists.refresh}>Повторить</Button>}
    {lists.rows.map(list => <label key={list.list_id}>
      <input type="checkbox" checked={selected.includes(list.list_id)} disabled={saving}
        onChange={event => setSelected(previous => event.target.checked ? [...previous, list.list_id] : previous.filter(id => id !== list.list_id))} />
      {' '}{list.name}{checking ? '' : counts[list.list_id] ? ` (уже в списке: ${counts[list.list_id]}/${runs.length})` : ''}
    </label>)}
    {lists.cursor && <Button type="button" variant="ghost" onClick={lists.more} disabled={lists.loading}>Ещё списки</Button>}
    <Input aria-label="Название нового списка" placeholder="Создать список" maxLength={100} value={name} disabled={saving} onChange={event => setName(event.target.value)} />
    {name.trim() && <Textarea aria-label="Описание нового списка" placeholder="Описание (необязательно)" maxLength={2000} value={description} disabled={saving} onChange={event => setDescription(event.target.value)} />}
    <div className="row">
      <Button type="button" variant="ghost" disabled={saving} onClick={() => closeForCurrentOpening()()}>Закрыть</Button>
      <Button type="submit" disabled={saving || !runs.length || (!selected.length && !name.trim())}>Добавить</Button>
    </div>
  </form>;
}
