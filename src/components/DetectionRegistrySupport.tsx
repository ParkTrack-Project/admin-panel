import { useEffect, useState } from 'react';
import { camerasApi } from '@/api/cameras';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, DataState } from './UiKit';

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit'
});

export function collectionDate(value?: string | null) {
  const date = value ? new Date(value) : undefined;
  return date && Number.isFinite(date.getTime()) ? dateFormatter.format(date) : '—';
}

export function useDetectionCameraNames(partnerId?: number) {
  const canView = useSessionStore(state => state.hasPermission('cameras.view'));
  const [names, setNames] = useState<Map<number, string>>(() => new Map());
  useEffect(() => {
    setNames(new Map());
    if (!canView) return;
    const controller = new AbortController();
    void camerasApi.list({ partner_id: partnerId }, controller.signal).then(rows => {
      if (!controller.signal.aborted) setNames(new Map(rows.map(row => [row.camera_id, row.title])));
    }).catch(() => {});
    return () => controller.abort();
  }, [canView, partnerId]);
  return names;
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
