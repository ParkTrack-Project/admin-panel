import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DetectionRunDetail, DetectionRunListItem } from '@/api/analytics';
import { contextReadSignal } from '@/api/http';
import { artifactFileExtension, detectionArtifactUrl, fetchPublishedArtifact, hasDetectionArtifact, resolveDetectionArtifact, type DetectionArtifactKind } from '@/api/detectionArtifacts';
import { loadDetectionPreview, hasDetectionPreview, type PreviewVariant } from '@/api/detectionPreviews';
import { Button, StatusPill } from './UiKit';
import { UiIcon } from './UiIcon';
import { closeDisclosureOnEscape } from '@/utils/focus';

const variants = [['raw', 'Исходный кадр'], ['annotated', 'Кадр с разметкой'], ['labels', 'Метки YOLO']] as const;

export default function DetectionViewport({ detail, variant }: { detail: DetectionRunDetail; variant: 'raw' | 'annotated' }) {
  const [comparison, setComparison] = useState(false);
  const [error, setError] = useState<string>();
  const [downloading, setDownloading] = useState(false);
  const downloadingRef = useRef(false);
  const downloadRequest = useRef<AbortController>();
  useEffect(() => () => downloadRequest.current?.abort(), [detail.detection_run_id]);
  const id = String(detail.canonical_detection_run_id ?? detail.detection_run_id);

  async function download(kind: typeof variants[number][0] | 'zip') {
    if (downloadingRef.current) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, contextReadSignal()]);
    downloadRequest.current = controller;
    downloadingRef.current = true;
    setDownloading(true);
    setError(undefined);
    try {
      let source: DetectionRunListItem = detail;
      async function readArtifact(part: DetectionArtifactKind, budget?: number) {
        let url = detectionArtifactUrl(detail, part);
        if (!url) {
          const resolved = await resolveDetectionArtifact(source, part, signal);
          source = resolved.detail;
          url = resolved.url;
        }
        if (!url) throw new Error('Файл недоступен для этого распознавания.');
        const response = await fetchPublishedArtifact(url, signal);
        if (!response.ok) throw new Error(`Хранилище вернуло HTTP ${response.status}.`);
        if (budget !== undefined && Number(response.headers.get('content-length')) > budget) {
          await response.body?.cancel();
          throw new Error('Архив превышает 64 МиБ.');
        }
        const blob = await response.blob();
        const extension = artifactFileExtension(part, blob.type, url);
        if (!extension || (part !== 'labels' && !blob.size)) throw new Error('Хранилище вернуло файл неожиданного типа или пустое изображение.');
        return { blob, extension, headers: response.headers };
      }
      let blob: Blob, filename: string;
      if (kind === 'zip') {
        const files: Record<string, Uint8Array> = {};
        let size = 0;
        for (const [part] of variants) {
          const response = await readArtifact(part, 64 * 1024 * 1024 - size);
          size += response.blob.size;
          if (size > 64 * 1024 * 1024) throw new Error('Архив превышает 64 МиБ.');
          files[`${part}.${response.extension}`] = new Uint8Array(await response.blob.arrayBuffer());
        }
        const { zipSync } = await import('fflate');
        blob = new Blob([zipSync(files)], { type: 'application/zip' });
        filename = `detection-${id}.zip`;
      } else {
        const response = await readArtifact(kind);
        blob = response.blob;
        filename = response.headers.get('content-disposition')?.match(/filename="([^"/\\]+)"/i)?.[1] ?? `detection-${id}-${kind}.${response.extension}`;
      }
      signal.throwIfAborted();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = filename;
      document.body.appendChild(anchor);
      try { anchor.click(); } finally { anchor.remove(); }
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (error) {
      if (!signal.aborted) setError('Не удалось скачать файл из хранилища. ' + (error instanceof TypeError
        ? 'Проверьте соединение и настройки CORS.' : error instanceof Error ? error.message : 'Повторите попытку.'));
    } finally {
      downloadingRef.current = false;
      setDownloading(false);
    }
  }

  const available = { raw: hasDetectionPreview(detail, 'raw'), annotated: hasDetectionPreview(detail, 'annotated'),
    labels: hasDetectionArtifact(detail, 'labels') };
  return <div className="detection-viewport">
    <ImagePanes frames={variants.slice(0, 2).filter(([kind]) => comparison || kind === variant).map(([kind, title]) => ({ key: `${id}:${kind}`, detail, variant: kind as PreviewVariant, title }))}
      controls={<Button variant="ghost" aria-pressed={comparison} onClick={() => setComparison(value => !value)}>Сравнить кадры</Button>} />
    <div className="analytics-review-controls">
      <details className="artifact-menu" onKeyDown={closeDisclosureOnEscape}><summary className="button icon-button" title="Скачать артефакты" aria-label="Скачать артефакты"><UiIcon name="download" /></summary>
        <div className="artifact-menu-items">
          {variants.map(([kind, title]) => <Button type="button" variant="ghost" key={kind} disabled={!available[kind] || downloading} onClick={() => void download(kind)}>{title}</Button>)}
          <Button variant="ghost" disabled={downloading || !Object.values(available).every(Boolean)} onClick={() => void download('zip')}>Все три файла (ZIP)</Button>
        </div>
      </details>{downloading && <small role="status">Скачивание…</small>}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function DetectionRunComparison({ runs, onClose, onRemove }: { runs: DetectionRunDetail[]; onClose: () => void; onRemove: (id: string) => void }) {
  const [variantsById, setVariantsById] = useState<Record<string, PreviewVariant>>({});
  return <section className="page-stack detection-comparison" aria-label="Сравнение распознаваний">
    <div className="detection-comparison-heading"><h2>Сравнение распознаваний</h2><span className="small">Масштаб и положение кадров синхронизированы</span></div>
    <ImagePanes frames={runs.map(detail => { const id = String(detail.canonical_detection_run_id ?? detail.detection_run_id); const variant = variantsById[id] ?? 'raw'; return { key: id, detail, variant, title: `#${id} · Камера #${detail.camera_id}`,
      actions: <><Button variant="ghost" aria-pressed={variant === 'raw'} onClick={() => setVariantsById(prev => ({ ...prev, [id]: 'raw' }))}>Исходный</Button><Button variant="ghost" aria-pressed={variant === 'annotated'} onClick={() => setVariantsById(prev => ({ ...prev, [id]: 'annotated' }))}>С разметкой</Button><Button className="icon-button" variant="ghost" title="Убрать из выбранных" aria-label={`Убрать #${id} из выбранных`} onClick={() => onRemove(id)}><UiIcon name="x" /></Button></> }; })}
      controls={<Button variant="outline" onClick={onClose}>Закрыть сравнение</Button>} />
  </section>;
}

function ImagePanes({ frames, controls }: { frames: { key: string; detail: DetectionRunDetail; variant: PreviewVariant; title: string; actions?: ReactNode }[]; controls: ReactNode }) {
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState<string>();
  const host = useRef<HTMLDivElement>(null);
  const panes = useRef(new Map<string, HTMLDivElement>());
  const drag = useRef<{ node: HTMLDivElement; x: number; y: number; left: number; top: number }>();
  const expectedScroll = useRef(new WeakMap<HTMLDivElement, [number, number]>());
  function syncScroll(source: HTMLDivElement) {
    const expected = expectedScroll.current.get(source);
    expectedScroll.current.delete(source);
    if (expected && Math.abs(source.scrollLeft - expected[0]) <= 1 && Math.abs(source.scrollTop - expected[1]) <= 1) return;
    const ratio = (offset: number, extent: number) => extent > 0 ? offset / extent : 0;
    for (const other of panes.current.values()) {
      if (source === other) continue;
      const x = Math.round(ratio(source.scrollLeft, source.scrollWidth - source.clientWidth) * (other.scrollWidth - other.clientWidth));
      const y = Math.round(ratio(source.scrollTop, source.scrollHeight - source.clientHeight) * (other.scrollHeight - other.clientHeight));
      if (Math.abs(x - other.scrollLeft) <= 1 && Math.abs(y - other.scrollTop) <= 1) continue;
      expectedScroll.current.set(other, [x, y]);
      other.scrollLeft = x;
      other.scrollTop = y;
    }
  }
  return <div className="detection-viewport" data-panes={frames.length > 1 ? 'multiple' : 'single'} ref={host}>
    <div className="analytics-review-controls">{controls}
      <Button variant="ghost" aria-label="Уменьшить масштаб" disabled={zoom === 1} onClick={() => setZoom(value => Math.max(1, value - 0.25))}><UiIcon name="minus" /></Button>
      <Button variant="ghost" onClick={() => setZoom(1)}>Вписать · {Math.round(zoom * 100)}%</Button>
      <Button variant="ghost" aria-label="Увеличить масштаб" disabled={zoom === 5} onClick={() => setZoom(value => Math.min(5, value + 0.25))}><UiIcon name="plus" /></Button>
      <Button variant="ghost" onClick={async () => {
        try {
          if (document.fullscreenElement === host.current) await document.exitFullscreen();
          else await host.current?.requestFullscreen();
          setError(undefined);
        } catch { setError('Полноэкранный режим недоступен.'); }
      }}>Полноэкранный режим</Button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className={frames.length > 1 ? 'analytics-image-compare' : undefined}>
      {frames.map(({ key, detail, variant, title, actions }) => {
        return <section key={key} className="detection-image-pane">
          <h3>{title}</h3>
          {actions && <div className="small detection-pane-meta">
            {[detail.started_at ? new Date(detail.started_at).toLocaleString('ru-RU') : '', detail.model_version]
              .filter(Boolean).join(' · ')}
          </div>}
          {actions && <div className="analytics-review-controls">{actions}</div>}
          <div className="detection-viewport-frame" ref={node => { if (node) panes.current.set(key, node); else panes.current.delete(key); }} tabIndex={0} role="region"
            data-zoomed={zoom > 1} aria-label={title} onScroll={event => syncScroll(event.currentTarget)}
            onPointerDown={event => {
              if (zoom === 1 || event.button !== 0 || event.pointerType === 'touch' || (event.target as HTMLElement).closest('button')) return;
              const node = event.currentTarget;
              drag.current = { node, x: event.clientX, y: event.clientY, left: node.scrollLeft, top: node.scrollTop };
              node.setPointerCapture(event.pointerId);
            }} onPointerMove={event => {
              const start = drag.current;
              if (!start || start.node !== event.currentTarget) return;
              start.node.scrollLeft = start.left + start.x - event.clientX;
              start.node.scrollTop = start.top + start.y - event.clientY;
            }} onLostPointerCapture={() => { drag.current = undefined; }}>
            {hasDetectionPreview(detail, variant) ? <div className="detection-image-fit" style={{ width: `${zoom * 100}%`, height: zoom > 1 ? `${zoom * 100}%` : undefined }}>
              <ReviewImage key={variant} detail={detail} variant={variant} title={title} />
            </div> : <p className="empty-state">Кадр отсутствует.</p>}
          </div>
          {actions && <div className="detection-pane-footer">
            {detail.my_rating && <StatusPill tone={detail.my_rating === 'correct' ? 'success' : detail.my_rating === 'incorrect' ? 'error' : 'warning'}>
              {detail.my_rating === 'correct' ? 'Верно' : detail.my_rating === 'incorrect' ? 'Неверно' : 'Частично верно'}
            </StatusPill>}
            <span className="small">Занято: {detail.occupied_count ?? detail.occupied ?? '—'} · Свободно: {detail.free_count ?? detail.free ?? '—'}</span>
          </div>}
        </section>;
      })}
    </div>
  </div>;
}

function ReviewImage({ detail, variant, title }: { detail: DetectionRunDetail; variant: PreviewVariant; title: string }) {
  const [attempt, setAttempt] = useState(0);
  const [resolved, setResolved] = useState<{ key: string; url?: string; error?: boolean }>();
  const [failedKey, setFailedKey] = useState<string>();
  const directUrl = detectionArtifactUrl(detail, variant);
  const key = JSON.stringify([detail.camera_id, detail.canonical_detection_run_id ?? detail.detection_run_id, variant, directUrl, attempt]);
  const preview = attempt === 0 && directUrl ? { url: directUrl, error: false } : resolved?.key === key ? resolved : undefined;

  useEffect(() => {
    if (attempt === 0 && directUrl) return;
    const controller = new AbortController();
    void loadDetectionPreview(detail, variant, controller.signal, attempt > 0).then(url => {
      if (!controller.signal.aborted) setResolved({ key, url });
    }).catch(() => {
      if (!controller.signal.aborted) setResolved({ key, error: true });
    });
    return () => controller.abort();
  }, [detail, variant, attempt, directUrl, key]);

  if (failedKey === key || preview?.error) return <p className="empty-state" role="alert">Не удалось показать кадр из хранилища.{' '}
    <Button variant="ghost" onClick={() => setAttempt(value => value + 1)}>Повторить</Button>
  </p>;
  if (!preview?.url) return <p className="empty-state" role="status">Загрузка кадра…</p>;
  return <img key={key} src={preview.url} alt={title} referrerPolicy="no-referrer" draggable={false}
    onError={() => setFailedKey(key)} />;
}
