import { useEffect, useRef, useState } from 'react';
import { collections, type ExportJob, type ExportOptions } from '@/api/detectionCollections';
import { downloadDetectionArchive } from '@/api/detectionArchives';
import { ApiRequestError } from '@/api/http';
import { Button, DataState, StatusPill } from './UiKit';
import { collectionError, useCursorRows } from './useCursorRows';

const defaults: ExportOptions = { include_raw: true, include_labels: true, include_annotated: false, include_manifest: true, skip_missing: false };
const options: [keyof ExportOptions, string][] = [['include_raw', 'Исходные кадры'], ['include_labels', 'Оригинальные метки YOLO'],
  ['include_annotated', 'Кадры с разметкой'], ['include_manifest', 'Файл manifest.json'], ['skip_missing', 'Пропускать отсутствующие файлы']];
const statuses: Record<ExportJob['status'], string> = {
  queued: 'В очереди', processing: 'Выполняется', completed: 'Готов', failed: 'Ошибка', expired: 'Срок истёк'
};
const active = (job: ExportJob) => job.status === 'queued' || job.status === 'processing';

type ZipSavePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] })
  => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array>> }>;

async function saveExport(jobId: number, filename: string) {
  const browser = window as Window & { showSaveFilePicker?: ZipSavePicker };
  let destination;
  try {
    destination = await browser.showSaveFilePicker?.({
      suggestedName: filename,
      types: [{ description: 'ZIP', accept: { 'application/zip': ['.zip'] } }]
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    throw error;
  }

  const response = await collections.download(jobId);
  if (!destination) {
    downloadDetectionArchive({ blob: await response.blob(), filename });
    return;
  }
  if (!response.body) throw new Error('Сервер не вернул архив.');
  const writable = await destination.createWritable().catch(async error => {
    await response.body?.cancel().catch(() => {});
    throw error;
  });
  await response.body.pipeTo(writable);
}

export default function DetectionExports({ listId, itemCount }: { listId: number; itemCount: number }) {
  const rows = useCursorRows(String(listId), (cursor, signal) => collections.exports(listId, { cursor }, signal));
  const [settings, setSettings] = useState(defaults);
  const [changes, setChanges] = useState<Record<number, ExportJob>>({});
  const [error, setError] = useState<string>();
  const [pollError, setPollError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const jobs = rows.rows.map(job => changes[job.export_id] ?? job);
  const activeIds = jobs.filter(active).map(job => job.export_id).join(',');
  useEffect(() => {
    if (!activeIds) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      const ids = activeIds.split(',').map(Number);
      const results = await Promise.allSettled(ids.map(id => collections.exportStatus(id, controller.signal)));
      if (controller.signal.aborted) return;
      const failed = results.find(result => result.status === 'rejected');
      setPollError(failed?.status === 'rejected' ? collectionError(failed.reason) : undefined);
      setChanges(previous => {
        const next = { ...previous };
        for (const result of results) if (result.status === 'fulfilled') next[result.value.export_id] = result.value;
        return next;
      });
      timer = window.setTimeout(poll, 4000);
    }
    if (activeIds) timer = window.setTimeout(poll, 2500);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [listId, activeIds]);

  async function action(job?: ExportJob) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (job) {
        await saveExport(job.export_id, `parktrack-list-${listId}-export-${job.export_id}.zip`);
      } else {
        await collections.startExport(listId, settings);
        rows.refresh();
      }
    } catch (err) {
      setError(collectionError(err));
      if (job && err instanceof ApiRequestError && err.status === 410) {
        setChanges(previous => ({ ...previous, [job.export_id]: { ...job, status: 'expired' } }));
      }
    } finally { lock.current = false; setBusy(false); }
  }

  return <section className="page-stack detection-export-workspace" id="list-exports" tabIndex={-1} aria-label="Экспорт ZIP">
    <h2>Экспорт ZIP</h2>
    <div className="detection-export-grid">
    <section className="section-panel detection-export-history">
      <div className="export-history-heading"><h3>История экспорта</h3>
        <Button variant="ghost" onClick={() => { setChanges({}); rows.refresh(); }}>Обновить историю</Button></div>
      {error && <DataState tone="error">{error}</DataState>}
      {pollError && !!activeIds && <p role="status">Не удалось обновить статус. {pollError}</p>}
      {rows.loading && <DataState tone="loading">Загрузка экспортов…</DataState>}
      {rows.error && <DataState tone="error">{rows.error}</DataState>}
      {!rows.loading && !rows.error && jobs.length === 0 && <DataState tone="empty">Экспортов пока нет. Создайте ZIP с нужными файлами.</DataState>}
      {jobs.map(job => <article key={job.export_id} className="export-job">
        <div className="export-job-heading"><strong>#{job.export_id} · {new Date(job.created_at).toLocaleString('ru-RU')}</strong>
          <StatusPill tone={job.status === 'completed' ? 'success' : job.status === 'failed' ? 'error' : active(job) ? 'info' : 'neutral'}>{statuses[job.status]}</StatusPill></div>
        <p className="small">Обработано {job.processed_detections}/{job.total_detections} · Пропущено {job.skipped_detections}</p>
        {active(job) && <progress aria-label="Готовность экспорта" max={job.total_detections || 1} value={job.processed_detections} />}
        {job.error_message && <p role="status">{job.error_message}{job.failed_detection_run_id ? ` · #${job.failed_detection_run_id}` : ''}</p>}
        {job.expires_at && <p className="small">Доступен до {new Date(job.expires_at).toLocaleString('ru-RU')}</p>}
        {job.status === 'completed' && <Button variant="outline" disabled={busy} onClick={() => void action(job)}>Скачать ZIP</Button>}
      </article>)}
      {rows.cursor && <Button variant="ghost" disabled={rows.loading} onClick={rows.more}>Ещё экспорты</Button>}
    </section>
    <form className="section-panel detection-export-options" onSubmit={event => {
      event.preventDefault();
      void action();
    }}>
      <h3>Параметры ZIP</h3>
      <p className="small">Архив формируется на сервере. Ход подготовки доступен в истории экспорта.</p>
      <fieldset className="export-option-fields" disabled={busy}>
        <legend>Содержимое архива</legend>
        {options.map(([key, label]) => <label key={key}>
          <input type="checkbox" checked={settings[key]} disabled={key === 'include_manifest' && settings.skip_missing}
            onChange={event => {
              const checked = event.target.checked;
              setSettings(previous => ({ ...previous, [key]: checked,
                ...(key === 'skip_missing' && checked && { include_manifest: true }) }));
            }} /> {label}
        </label>)}
      </fieldset>
      <Button type="submit" disabled={busy || !itemCount || !(settings.include_raw || settings.include_annotated || settings.include_labels)}>Создать ZIP</Button>
      {!itemCount && <small>Для экспорта нужны доступные распознавания в списке.</small>}
    </form>
    </div>
  </section>;
}
