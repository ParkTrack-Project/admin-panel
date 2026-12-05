import { useEffect, useRef, useState } from 'react';
import type { CursorPage } from '@/api/detectionCollections';
import { ApiRequestError } from '@/api/http';

export function collectionError(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.status === 403) return 'Недостаточно прав или доступ к данным отозван.';
    if (error.status === 404) return 'Запись или метод API недоступны.';
    if (error.status === 410) return 'Срок хранения архива истёк.';
    if (error.status === 429) return 'Достигнут лимит операций. Повторите позже.';
    if (error.status === 400 || error.status === 422) return 'Проверьте введённые параметры и повторите запрос.';
    if (error.status !== undefined && error.status >= 500) return 'Сервер временно недоступен. Повторите запрос позже.';
  }
  return error instanceof Error ? error.message : 'Не удалось выполнить запрос.';
}

export function useCursorRows<T>(key: string, load: (cursor: string | undefined, signal: AbortSignal) => Promise<CursorPage<T>>) {
  const loader = useRef(load);
  loader.current = load;
  const active = useRef<AbortController>();
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; rows: T[]; cursor?: string; loading: boolean; error?: string }>({ key, rows: [], loading: true });
  function run(cursor?: string) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState(previous => ({ key, rows: previous.key === key ? previous.rows : [], cursor, loading: true }));
    void loader.current(cursor, controller.signal).then(result => {
      controller.signal.throwIfAborted();
      if (cursor && result.next_cursor === cursor) throw new Error('Сервер вернул тот же курсор.');
      setState(previous => ({ key, rows: cursor ? [...previous.rows, ...result.items] : result.items,
        cursor: result.next_cursor ?? undefined, loading: false }));
    }).catch(error => {
      if (!controller.signal.aborted) setState(previous => ({ ...previous, loading: false, error: collectionError(error),
        ...(error instanceof ApiRequestError && (error.status === 403 || error.status === 404) ? { rows: [], cursor: undefined } : {}) }));
    }).finally(() => { if (active.current === controller) active.current = undefined; });
  }
  useEffect(() => {
    run();
    return () => active.current?.abort();
  }, [key, revision]);
  const current = state.key === key ? state : { key, rows: [], loading: true };
  return { ...current, more: () => { if (current.cursor && !current.loading && !active.current) run(current.cursor); },
    refresh: () => setRevision(value => value + 1) };
}
