import { useEffect, useRef, useState } from 'react';
import { contextReadSignal } from '@/api/http';
import {
  artifactFileExtension,
  fetchPublishedArtifact,
  resolveDetectionArtifact,
  type DetectionArtifactKind,
} from '@/api/detectionArtifacts';
import { downloadDetectionArchive, readArtifactBytes } from '@/api/detectionArchives';
import { Check, down, Icon, toggle, type Close } from './Controls';
import type { Frame } from './data';

const formats = [
  ['raw', 'Исходные кадры', 'Исходный кадр', 'Image'],
  ['annotated', 'Кадры с разметкой', 'Кадр с разметкой', 'ScanLine'],
  ['labels', 'Метки YOLO', 'Метки YOLO', 'FileText'],
] as const;
const all = formats.map(([key]) => key);

export default function Export({
  current,
  selected,
  records,
  camera,
  entire,
  download,
  close,
}: {
  current?: Frame;
  selected: Frame[];
  records: Frame[];
  camera: string;
  entire: (signal: AbortSignal) => Promise<Frame[]>;
  download: boolean;
  close: Close;
}) {
  const [scope, setScope] = useState(current ? 'current' : selected.length ? 'selected' : 'period');
  const [kinds, setKinds] = useState<DetectionArtifactKind[]>(all);
  const [progress, setProgress] = useState('');
  const [error, fail] = useState('');
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  async function start(parts: DetectionArtifactKind[], zip: boolean) {
    if (controller.current || !parts.length) return;
    controller.current = new AbortController();
    const signal = AbortSignal.any([controller.current.signal, contextReadSignal()]);
    setProgress('Подготовка…');
    fail('');
    try {
      const rows = (
        scope === 'current' && current ? [current] : scope === 'selected' ? selected : await entire(signal)
      ).filter((r) => r.status !== 'failed');
      if (!rows.length) throw new Error('Нет доступных кадров для экспорта.');
      const files: Record<string, Uint8Array> = {};
      let budget = 64 * 1024 * 1024;
      for (const [i, row] of rows.entries()) {
        setProgress('Загрузка · ' + (i + 1) + ' из ' + rows.length);
        for (const kind of parts) {
          const { url } = await resolveDetectionArtifact(row, kind, signal);
          if (!url) throw new Error('Нет файла ' + kind + ' для #' + row.id);
          const response = await fetchPublishedArtifact(url, signal);
          if (!response.ok) throw new Error('Хранилище вернуло HTTP ' + response.status + ' для #' + row.id);
          const ext = artifactFileExtension(kind, response.headers.get('content-type') ?? '', url);
          const bytes = await readArtifactBytes(response, budget);
          if (!bytes) throw new Error('Превышен лимит 64 МиБ. Выберите меньше кадров.');
          if (!ext || (!bytes.length && kind !== 'labels')) throw new Error('Некорректный файл для #' + row.id);
          budget -= bytes.length;
          const filename = 'detection-' + row.id + '-' + kind + '.' + ext;
          signal.throwIfAborted();
          if (!zip)
            downloadDetectionArchive({
              filename,
              blob: new Blob([bytes.slice()], { type: response.headers.get('content-type') ?? '' }),
            });
          else files[filename] = bytes;
        }
      }
      if (zip) {
        const { zipSync } = await import('fflate');
        signal.throwIfAborted();
        downloadDetectionArchive({
          filename: 'recognitions.zip',
          blob: new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }),
        });
      }
      close();
    } catch (e) {
      if (!signal.aborted)
        fail(e instanceof TypeError ? 'Проверьте соединение и настройки CORS хранилища.' : String(e));
    } finally {
      controller.current = undefined;
      setProgress('');
    }
  }
  return (
    <>
      {download ? (
        <div className="list">
          {formats.map(([kind, , title, icon]) => (
            <button className="item" key={kind} disabled={!!progress} onClick={() => start([kind], false)}>
              <Icon name={icon} />
              {title}
            </button>
          ))}
          <div className="rule" />
          <button className="item" disabled={!!progress} onClick={() => start(all, true)}>
            <Icon name="FileArchive" />
            Все 3 файла (ZIP)
          </button>
        </div>
      ) : (
        <>
          <label className="fieldgroup">
            Какие распознавания выгрузить
            <span className="select">
              <select value={scope} onChange={(e) => setScope(e.target.value)}>
                {current && <option value="current">Текущий кадр</option>}
                {!current && !!selected.length && <option value="selected">Выбранные распознавания</option>}
                <option value="period">По выбранному периоду</option>
              </select>
              {down}
            </span>
          </label>
          <div className="sub col g4">
            <b>{camera}</b>
            <small>
              {scope === 'current'
                ? '#' + current?.id
                : scope === 'selected'
                  ? 'Выбрано · ' + selected.length
                  : 'За весь период с учётом фильтров · загружено ' + records.length}
            </small>
          </div>
          <div className="col">
            <div className="between">
              <small>Содержимое архива</small>
              <small>Формат</small>
            </div>
            {formats.map(([k, t]) => (
              <div className="exline" key={k}>
                <label className="box">
                  <Check label={t} checked={kinds.includes(k)} change={() => setKinds(toggle(kinds, k))} />
                  {t}
                </label>
                <span className="format-tag">{k === 'labels' ? 'TXT' : 'Оригинал'}</span>
              </div>
            ))}
          </div>
          <div className="note row">
            <Icon name="FileArchive" />
            Один ZIP до 64 МиБ. Кадры с ошибкой обработки пропускаются.
          </div>
          <div className="foot">
            <button className="ghost" onClick={close}>
              Отмена
            </button>
            <button className="primary" disabled={!kinds.length || !!progress} onClick={() => start(kinds, true)}>
              Скачать ZIP
            </button>
          </div>
        </>
      )}
      {progress && <span role="status">{progress}</span>}
      {error && <span role="alert">{error}</span>}
    </>
  );
}
