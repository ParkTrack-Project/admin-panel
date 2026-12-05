import { useRef, useState } from 'react';
import { analyticsApi, type DetectionRunDetail } from '@/api/analytics';
import { ApiRequestError } from '@/api/http';
import { Button } from './UiKit';

const variants = [['raw', 'Исходный кадр'], ['annotated', 'Кадр с разметкой'], ['labels', 'Метки YOLO']] as const;

export default function DetectionViewport({ detail, variant }: { detail: DetectionRunDetail; variant: 'raw' | 'annotated' }) {
  const [comparison, setComparison] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState<string>();
  const [downloading, setDownloading] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const panes = useRef<Partial<Record<'raw' | 'annotated', HTMLDivElement | null>>>({});
  const id = String(detail.canonical_detection_run_id ?? detail.detection_run_id);
  const urls = { raw: detail.raw_snapshot_url, annotated: detail.annotated_snapshot_url };

  async function download(kind: typeof variants[number][0]) {
    setDownloading(true);
    setError(undefined);
    try {
      const { blob } = await analyticsApi.detectionArtifact(id, kind);
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = `detection-${id}-${kind}.${kind === 'labels' ? 'txt' : blob.type.includes('png') ? 'png' : 'jpg'}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (error) {
      setError(error instanceof ApiRequestError && error.status === 404 ? 'Артефакт отсутствует.' : 'Не удалось скачать артефакт. Повторите попытку.');
    } finally {
      setDownloading(false);
    }
  }

  const available = { raw: detail.has_raw_snapshot ?? Boolean(urls.raw), annotated: detail.has_annotated_snapshot ?? Boolean(urls.annotated),
    labels: detail.has_labels ?? Boolean(detail.yolo_labels_url) };
  return <div className="detection-viewport" ref={host}>
    <div className="analytics-review-controls">
      <Button variant="ghost" aria-pressed={comparison} onClick={() => setComparison(value => !value)}>Сравнить кадры</Button>
      <Button variant="ghost" aria-label="Уменьшить масштаб" onClick={() => setZoom(value => Math.max(1, value - 0.25))}>−</Button>
      <Button variant="ghost" onClick={() => setZoom(1)}>Вписать · {Math.round(zoom * 100)}%</Button>
      <Button variant="ghost" aria-label="Увеличить масштаб" onClick={() => setZoom(value => Math.min(5, value + 0.25))}>+</Button>
      <Button variant="ghost" onClick={async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else await host.current?.requestFullscreen();
        } catch { setError('Полноэкранный режим недоступен.'); }
      }}>Полноэкранный режим</Button>
    </div>
    <div className={comparison ? 'analytics-image-compare' : undefined}>
      {variants.slice(0, 2).filter(([kind]) => comparison || kind === variant).map(([key, title]) => {
        const kind = key as 'raw' | 'annotated';
        return <section key={kind}>
          <h3>{title}</h3>
          <div className="detection-viewport-frame" ref={node => { panes.current[kind] = node; }} tabIndex={0}
            aria-label={title} onScroll={event => {
              if (!comparison) return;
              const source = event.currentTarget;
              const other = panes.current[kind === 'raw' ? 'annotated' : 'raw'];
              if (!other) return;
              const ratio = (offset: number, extent: number) => extent > 0 ? offset / extent : 0;
              const x = Math.round(ratio(source.scrollLeft, source.scrollWidth - source.clientWidth) * (other.scrollWidth - other.clientWidth));
              const y = Math.round(ratio(source.scrollTop, source.scrollHeight - source.clientHeight) * (other.scrollHeight - other.clientHeight));
              if (Math.abs(x - other.scrollLeft) > 1) other.scrollLeft = x;
              if (Math.abs(y - other.scrollTop) > 1) other.scrollTop = y;
            }}>
            {urls[kind] ? <ReviewImage url={urls[kind]!} title={title} zoom={zoom} />
              : <p className="empty-state">Кадр отсутствует.</p>}
          </div>
        </section>;
      })}
    </div>
    <div className="analytics-review-controls">
      {variants.map(([kind, title]) => <Button variant="outline" key={kind} disabled={!available[kind] || downloading}
        onClick={() => void download(kind)}>{available[kind] ? `Скачать · ${title}` : `Недоступно · ${title}`}</Button>)}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}

function ReviewImage({ url, title, zoom }: { url: string; title: string; zoom: number }) {
  const [failed, setFailed] = useState(false);
  return failed ? <p className="empty-state">Не удалось показать кадр.</p>
    : <img src={url} alt={title} style={{ width: `${zoom * 100}%` }} onError={() => setFailed(true)} />;
}
