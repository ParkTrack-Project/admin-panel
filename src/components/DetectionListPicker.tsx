import { useEffect, useRef, useState } from 'react';
import { collections } from '@/api/detectionCollections';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { Button, Input } from './UiKit';
import { collectionError, useCursorRows } from './useCursorRows';

export default function DetectionListPicker({ ids }: { ids: Array<number | string> }) {
  const runs = [...new Set(ids.map(Number))].filter(id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647);
  const key = runs.join(',');
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" disabled={!runs.length} onClick={() => {
      dialog.current?.showModal();
      setOpen(true);
    }}>В мои списки{runs.length > 1 ? ` (${runs.length})` : ''}</Button>
    <dialog className="detection-list-picker" ref={dialog} aria-label="Добавить в мои списки" onClose={() => setOpen(false)}>
      {open && <Picker key={key} runs={runs} onClose={() => dialog.current?.close()} />}
    </dialog>
  </>;
}

function Picker({ runs, onClose }: { runs: number[]; onClose: () => void }) {
  const lists = useCursorRows('picker', (cursor, signal) => collections.lists({ cursor }, signal));
  const [selected, setSelected] = useState<number[]>([]);
  const [name, setName] = useState('');
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string>();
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
    if (busy.current || (!selected.length && !name.trim())) return;
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const destinations = [...selected];
      if (name.trim()) {
        const list = await collections.create({ name: name.trim(), description: null });
        destinations.push(list.list_id);
        setName('');
        setSelected(destinations);
      }
      const results = await Promise.allSettled(destinations.map(id => collections.add(id, runs)));
      const failed = destinations.filter((_, index) => results[index].status === 'rejected');
      if (failed.length) {
        setSelected(failed);
        const first = results.find(result => result.status === 'rejected');
        setError(first?.status === 'rejected' ? collectionError(first.reason) : 'Не удалось добавить распознавания.');
        lists.refresh();
        return;
      }
      useFeedbackStore.getState().success('Распознавания добавлены в списки.');
      onClose();
    } catch (err) { setError(collectionError(err)); }
    finally { busy.current = false; setSaving(false); }
  }
  return <form className="page-stack" onSubmit={add}>
    <h2>Добавить в мои списки</h2>
    {lists.loading && <p role="status">Загрузка списков…</p>}
    {(error || lists.error) && <p role="alert">{error ?? lists.error}</p>}
    {lists.error && <Button type="button" variant="ghost" onClick={lists.refresh}>Повторить</Button>}
    {lists.rows.map(list => <label key={list.list_id}>
      <input type="checkbox" checked={selected.includes(list.list_id)} disabled={saving}
        onChange={event => setSelected(previous => event.target.checked ? [...previous, list.list_id] : previous.filter(id => id !== list.list_id))} />
      {' '}{list.name}{checking ? '' : counts[list.list_id] ? ` · уже в списке: ${counts[list.list_id]}/${runs.length}` : ''}
    </label>)}
    {lists.cursor && <Button type="button" variant="ghost" onClick={lists.more} disabled={lists.loading}>Ещё списки</Button>}
    <Input aria-label="Название нового списка" placeholder="Создать список" maxLength={100} value={name} onChange={event => setName(event.target.value)} />
    <div className="row">
      <Button type="button" variant="ghost" onClick={onClose}>Закрыть</Button>
      <Button type="submit" disabled={saving || (!selected.length && !name.trim())}>Добавить</Button>
    </div>
  </form>;
}
