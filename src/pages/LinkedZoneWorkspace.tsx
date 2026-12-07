import { useEffect, useState, type ReactNode } from 'react';
import { camerasApi } from '@/api/cameras';
import { ApiRequestError } from '@/api/http';
import { listAllZones, zonesApi } from '@/api/zones';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, DataState } from '@/components/UiKit';
import { routeHref } from '@/router/routes';
import { useStore } from '@/store/useStore';
import type { ViewMode } from '@/types';

export default function LinkedZoneWorkspace({ zoneId, geometry, from, children }: {
  zoneId: string; geometry: 'frame' | 'map'; from?: string | null;
  children: (returnHref: string) => ReactNode;
}) {
  const partnerId = useSessionStore(state => state.currentPartnerId);
  const canEdit = useSessionStore(state => state.hasPermission('zones.view') && state.hasPermission('zones.update'));
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<{ message: string; retryable: boolean }>();
  const [retry, setRetry] = useState(0);
  const returnHref = routeHref('zones', { zoneId, ...(from && { from }) });

  useEffect(() => {
    if (!canEdit) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError(undefined);
    setReady(false);
    async function prepare() {
      try {
        const zone = await zonesApi.get(zoneId, signal);
        if (partnerId !== undefined && zone.partner_id !== partnerId) {
          setError({ message: 'Зона недоступна в выбранной организации.', retryable: false });
          return;
        }
        const [zones, camera] = await Promise.all([
          listAllZones({ camera_id: zone.camera_id, partner_id: partnerId }, signal),
          camerasApi.get(zone.camera_id, signal).catch(err => {
            if (err instanceof ApiRequestError && err.status === 403) return undefined;
            throw err;
          })
        ]);
        signal.throwIfAborted();
        const viewMode: ViewMode = geometry === 'map' ? 'zoneMapSelector' : 'labeler';
        useStore.getState().setCamera(String(zone.camera_id));
        const workspaceZones = [zone, ...zones.filter(item => String(item.id) !== zoneId)];
        useStore.setState({
          cameraMeta: camera,
          zones: workspaceZones, savedZones: workspaceZones,
          activeZoneId: zone.id,
          activeVertexIndex: 0,
          zoneDraft: null, redrawZoneId: undefined, geometryUndo: [], geometryRedo: [],
          labelerReturnRoute: 'zones',
          viewMode,
          tool: geometry === 'map' ? 'select' : 'editZone'
        });
        setReady(true);
      } catch (err) {
        if (signal.aborted) return;
        const status = err instanceof ApiRequestError ? err.status : undefined;
        setError({
          message: status === 403 ? 'Недостаточно прав для открытия редактора.' : status === 404 ? 'Зона или камера не найдена.' : 'Не удалось открыть редактор зоны.',
          retryable: status !== 403 && status !== 404
        });
        controller.abort();
      }
    }
    void prepare();
    return () => controller.abort();
  }, [canEdit, geometry, partnerId, retry, zoneId]);

  if (canEdit && ready) return children(returnHref);
  return <section className="page-stack">
    <a href={returnHref}>← К зоне</a>
    {!canEdit ? <DataState tone="empty">Недостаточно прав для открытия редактора.</DataState>
      : error ? <DataState tone="error">{error.message}{' '}
        {error.retryable && <Button variant="ghost" onClick={() => setRetry(value => value + 1)}>Повторить</Button>}
      </DataState> : <DataState tone="loading">Загрузка редактора…</DataState>}
  </section>;
}
