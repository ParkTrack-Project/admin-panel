import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiRequestError } from '@/api/http';
import { camerasApi, type Camera } from '@/api/cameras';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, DataState } from '@/components/UiKit';
import { zoneGeometry } from '@/geometry/zoneGeometry';
import type { ParkingZone, PxPoint } from '@/types';

const ZoneMapPreview = lazy(() => import('@/components/ZoneMapPreview'));

export default function ZoneGeometryPreviews({ zone, camera, frameLink, mapLink }: {
  zone: ParkingZone; camera?: Camera; frameLink?: ReactNode; mapLink?: ReactNode;
}) {
  const { frame, map } = zoneGeometry(zone);
  return <div className="zone-previews">
    <Preview title="Контур на кадре" link={frameLink}>
      {frame ? <FramePreview cameraId={zone.camera_id} camera={camera} points={frame} />
        : <DataState tone="empty">Контур на кадре отсутствует или неполный.</DataState>}
    </Preview>
    <Preview title="Геометрия на карте" link={mapLink}>
      {map ? <Suspense fallback={<DataState tone="loading">Загрузка карты…</DataState>}><MapPreview rings={map} /></Suspense>
        : <DataState tone="empty">Контур на карте отсутствует или неполный.</DataState>}
    </Preview>
  </div>;
}

function MapPreview({ rings }: { rings: PxPoint[][] }) {
  const [retry, setRetry] = useState(0);
  return <ZoneMapPreview key={retry} rings={rings} onRetry={() => setRetry(value => value + 1)} />;
}

function Preview({ title, link, children }: { title: string; link?: ReactNode; children: ReactNode }) {
  const host = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '128px' });
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  return <section ref={host} className="detail-card zone-preview">
    <h3>{title}</h3>
    {visible ? children : <div className="zone-preview-placeholder" />}
    {link}
  </section>;
}

function FramePreview({ cameraId, camera, points }: { cameraId: number; camera?: Camera; points: PxPoint[] }) {
  const stored = useSessionStore(state => state.hasPermission('analytics.view') || state.hasPermission('admin.analytics.view'));
  const live = useSessionStore(state => state.hasPermission('admin.monitoring.view'));
  const [retry, setRetry] = useState(0);
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [size, setSize] = useState<PxPoint>();

  useEffect(() => {
    if (!stored && !live) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const load = async () => {
      try {
        let snapshot;
        try {
          snapshot = await camerasApi.getSnapshot(cameraId, stored ? 'detection' : 'latest', controller.signal);
        } catch (err) {
          if (controller.signal.aborted || !stored || !live) throw err;
          snapshot = await camerasApi.getSnapshot(cameraId, 'latest', controller.signal);
        }
        if (snapshot.image_url.startsWith('blob:')) objectUrl = snapshot.image_url;
        if (controller.signal.aborted) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          return;
        }
        setUrl(snapshot.image_url);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiRequestError && err.status === 404) setError('Кадр камеры пока недоступен.');
        else if (err instanceof ApiRequestError && err.status === 403) setError('Недостаточно прав для просмотра кадра.');
        else setError('Не удалось загрузить кадр камеры.');
      }
    };
    void load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [cameraId, live, stored, retry]);

  if (!live && !stored) return <DataState tone="empty">Недостаточно прав для просмотра кадра.</DataState>;
  if (error) return <DataState tone="error">{error}{' '}
    <Button variant="ghost" onClick={() => { setError(undefined); setUrl(undefined); setSize(undefined); setRetry(value => value + 1); }}>Повторить</Button>
  </DataState>;
  if (!url) return <DataState tone="loading">Загрузка кадра…</DataState>;

  const width = size?.x || camera?.image_width;
  const height = size?.y || camera?.image_height;
  return <div className="zone-preview-frame">
    <img src={url} alt="Кадр камеры с контуром парковочной зоны" referrerPolicy="no-referrer" onLoad={event => {
      setSize({ x: event.currentTarget.naturalWidth, y: event.currentTarget.naturalHeight });
    }} onError={() => setError('Не удалось показать кадр камеры.')} />
    {width && height && <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <polygon points={points.map(({ x, y }) => `${x},${y}`).join(' ')} />
    </svg>}
  </div>;
}
