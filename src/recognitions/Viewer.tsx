import { createPortal } from 'react-dom';
import { HeaderActionsContext } from '@/layout/shellPageInfo';
import { UiIcon } from '@/components/UiIcon';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  analyticsApi,
  type DetectionFeedback,
  type DetectionFeedbackErrorType,
  type DetectionFeedbackRating,
} from '@/api/analytics';
import { ApiRequestError } from '@/api/http';
import { detectionArtifactUrl } from '@/api/detectionArtifacts';
import { useSessionStore } from '@/auth/sessionStore';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { usePendingChanges } from '@/router/pendingChanges';
import { confidence, dateLabel, timestamp, type Frame, type Observation } from './data';
import { down, Icon, Panel, type Open } from './Controls';

const errors: Record<DetectionFeedbackErrorType, string> = {
  false_negative_car: 'Машина пропущена',
  false_positive_car: 'Ложное распознавание',
  wrong_zone_assignment: 'Неверная привязка к зоне',
  bad_lighting: 'Плохое освещение',
  bad_camera_angle: 'Неудачный ракурс',
  calibration_problem: 'Ошибка калибровки',
  other: 'Другое',
};
const shortcuts = [
  ['1', 'Исходный кадр'],
  ['2', 'Кадр с разметкой'],
  ['3', 'Верно'],
  ['4', 'Есть ошибка'],
  ['← / →', 'Смена кадра'],
  ['+ / −', 'Масштаб'],
  ['0', 'Вписать в окно'],
  ['F', 'На весь экран'],
  ['Esc', 'Закрыть панель или выйти'],
  ['Enter', 'Сохранить оценку'],
  ['Ctrl K', 'Поиск'],
  ['?', 'Показать сочетания'],
];

function Metrics({ row }: { row: Observation }) {
  return (
    <div className="row parking-metrics">
      {['Занято', 'Свободно', 'Всего'].map((label, i) => (
        <div className="stat" key={label}>
          <small>{label}</small>
          <strong className={i === 1 ? 'deep' : ''}>
            {[row.occupied_count, row.free_count, row.capacity][i] ?? '—'}
          </strong>
        </div>
      ))}
    </div>
  );
}
function Scene({
  url,
  zoom,
  magnify,
  full,
}: {
  url?: string;
  zoom: number;
  magnify: (n: number) => void;
  full: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const [offset, set] = useState([0, 0]);
  const points = useRef(new Map<number, number[]>());
  const fit = (x: number, y: number) => {
    const rect = host.current?.getBoundingClientRect();
    const limit = (n: number, size = 0) => Math.sign(n) * Math.min(Math.abs(n), (size * (zoom / 100 - 1)) / 2);
    set([limit(x, rect?.width), limit(y, rect?.height)]);
  };
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const resize = new ResizeObserver(() => fit(offset[0], offset[1]));
    resize.observe(node);
    const wheel = (e: WheelEvent) => {
      if (full || e.ctrlKey) {
        e.preventDefault();
        magnify(zoom + (e.deltaY < 0 ? 25 : -25));
      }
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      resize.disconnect();
      node.removeEventListener('wheel', wheel);
    };
  }, [zoom, full, url, failed]);
  if (!url || failed)
    return (
      <div className="scene unavailable">
        <Icon name="Image" size={28} />
        <strong>Кадр недоступен</strong>
        {failed && <button onClick={() => setFailed(false)}>Повторить</button>}
      </div>
    );
  return (
    <div
      ref={host}
      className={'scene' + (zoom > 100 ? ' enlarged' : '')}
      onDoubleClick={() => magnify(zoom === 100 ? 175 : 100)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        points.current.set(e.pointerId, [e.clientX, e.clientY]);
      }}
      onLostPointerCapture={(e) => points.current.delete(e.pointerId)}
      onPointerMove={(e) => {
        const prev = points.current.get(e.pointerId);
        if (!prev) return;
        const second = [...points.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
        if (second) {
          const before = Math.hypot(prev[0] - second[0], prev[1] - second[1]);
          if (before > 1) magnify((zoom * Math.hypot(e.clientX - second[0], e.clientY - second[1])) / before);
        } else if (zoom > 100) fit(offset[0] + e.clientX - prev[0], offset[1] + e.clientY - prev[1]);
        points.current.set(e.pointerId, [e.clientX, e.clientY]);
      }}
    >
      <div className="slide">
        <div
          className="pan"
          style={{ transform: 'translate(' + offset[0] + 'px,' + offset[1] + 'px) scale(' + zoom / 100 + ')' }}
        >
          <img
            draggable={false}
            src={url}
            alt="Кадр распознавания"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
        </div>
      </div>
    </div>
  );
}

export default function Viewer({
  row,
  camera,
  move,
  open,
  overlay,
  saved,
  count,
  details,
  back,
  filters,
}: {
  row: Frame;
  camera: string;
  move: (delta: number) => void;
  open: Open;
  overlay: boolean;
  saved: (r: DetectionFeedbackRating) => void;
  count: number;
  details: () => void;
  back: () => void;
  filters: ReactNode;
}) {
  const actionsHost = useContext(HeaderActionsContext);
  const canWrite = useSessionStore((s) => s.hasPermission('analytics.feedback.create'));
  const [marked, mark] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [full, expand] = useState(false);
  const [parking, showParking] = useState(false);
  const [note, showNote] = useState(false);
  const [panel, setPanel] = useState<{ name: 'params' | 'keys' | 'zoom'; anchor?: HTMLElement }>();
  const [form, setForm] = useState<DetectionFeedback>({});
  const [dirty, change] = useState(false);
  const [loading, load] = useState(true);
  const [error, fail] = useState('');
  const [retry, refresh] = useState(0);
  const [busy, saving] = useState(false);
  const failed = row.status === 'failed';
  const incorrect = form.rating === 'incorrect' || form.rating === 'partially_correct';
  const status = failed ? 'Ошибка' : row.status === 'partial' ? 'Частично' : row.status === 'success' ? 'Успешно' : '—';
  const time = timestamp(row);
  const total = row.capacity;
  const occupied = form.expected_occupied_count ?? row.occupied_count;
  const free = form.expected_free_count ?? row.free_count;
  usePendingChanges(dirty);
  useEffect(() => {
    const ctrl = new AbortController();
    load(true);
    fail('');
    change(false);
    showNote(false);
    showParking(false);
    if (failed) {
      expand(false);
      load(false);
      return;
    }
    analyticsApi
      .myDetectionFeedback(row.id, ctrl.signal)
      .catch((e) => {
        if (e instanceof ApiRequestError && e.status === 404) return { rating: 'correct' };
        throw e;
      })
      .then((data) => {
        if (!ctrl.signal.aborted) setForm(data);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(e.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) load(false);
      });
    return () => ctrl.abort();
  }, [row.id, failed, retry]);
  function edit(patch: DetectionFeedback) {
    setForm({ ...form, ...patch });
    change(true);
  }
  function rate(rating: DetectionFeedbackRating) {
    if (canWrite && !loading && !busy && !error && !failed) edit({ rating });
  }
  function magnify(n: number) {
    if (Number.isFinite(n)) setZoom(Math.max(100, Math.round(n)));
  }
  async function save() {
    if (!canWrite || busy || loading || error || failed || !form.rating) return;
    const id = row.id;
    saving(true);
    try {
      const result = await analyticsApi.saveMyDetectionFeedback(id, {
        rating: form.rating as DetectionFeedbackRating,
        comment: form.comment?.trim() || null,
        error_type: incorrect ? (form.error_type as DetectionFeedbackErrorType) || null : null,
        expected_occupied_count: incorrect ? occupied : null,
        expected_free_count: incorrect ? free : null,
      });
      setForm(result);
      change(false);
      saved(result.rating as DetectionFeedbackRating);
      useFeedbackStore.getState().success('Оценка сохранена');
    } catch (e) {
      useFeedbackStore.getState().error(String(e));
    } finally {
      saving(false);
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        panel ||
        overlay ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable=true],[role=tab]'))
      )
        return;
      if (e.key === 'Escape' && full) {
        expand(false);
        return;
      }
      if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.closest('button,a')) return;
      const commands: Record<string, () => void> = {
        ArrowLeft: () => move(-1),
        ArrowRight: () => move(1),
        Digit1: () => mark(false),
        Digit2: () => mark(true),
        Digit3: () => rate('correct'),
        Digit4: () => rate('incorrect'),
        KeyF: () => !failed && expand(!full),
        Equal: () => magnify(zoom + 25),
        Minus: () => magnify(zoom - 25),
        Digit0: () => magnify(100),
        Enter: save,
        NumpadAdd: () => magnify(zoom + 25),
        NumpadSubtract: () => magnify(zoom - 25),
        '?': () => setPanel({ name: 'keys' }),
      };
      const command = commands[e.key === '?' ? '?' : e.code.replace(/^Numpad(\d)$/, 'Digit$1')];
      if (command && !busy) {
        e.preventDefault();
        if (!e.repeat || e.key !== 'Enter') command();
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const ztools = (cls = '') => (
    <div className={'ztools ' + cls}>
      <button className="icon" aria-label="Уменьшить" onClick={() => magnify(zoom - 25)}>
        <Icon name="Minus" />
      </button>
      <button
        className="plain"
        aria-label="Масштаб"
        onClick={(e) => setPanel({ name: 'zoom', anchor: e.currentTarget })}
      >
        {zoom}%{down}
      </button>
      <button className="icon" aria-label="Увеличить" onClick={() => magnify(zoom + 25)}>
        <Icon name="Plus" />
      </button>
    </div>
  );
  const bar = (
    <div className="bar">
      {full && (
        <div className="col g4 fullLabel">
          <b>{camera}</b>
          <small>
            {dateLabel(time)} · #{row.id}
          </small>
        </div>
      )}
      {failed ? (
        <strong>Кадр распознавания</strong>
      ) : (
        <>
          <div className="seg">
            {['Исходный', 'С разметкой'].map((label, i) => (
              <button
                key={label}
                className={marked === !!i ? 'active' : ''}
                aria-pressed={marked === !!i}
                onClick={() => mark(!!i)}
              >
                <Icon name={i ? 'ScanLine' : 'Image'} size={16} />
                {label}
                <kbd>{i + 1}</kbd>
              </button>
            ))}
          </div>
          <div className="actions">
            {ztools()}
            <div className="sep" />
            <button className="plain" aria-label="Скачать кадр" onClick={(e) => open('download', e.currentTarget)}>
              <Icon name="Download" />
              <span className="downloadChevron">{down}</span>
            </button>
            <button
              className={full ? 'ghost' : 'icon'}
              aria-label={full ? 'Выйти из полноэкранного режима' : 'На весь экран'}
              onClick={() => expand(!full)}
            >
              <Icon name={full ? 'Minimize' : 'Maximize'} />
              {full && (
                <>
                  <span className="closeText">Выйти</span>
                  <kbd>Esc</kbd>
                </>
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
  const url = failed ? undefined : detectionArtifactUrl(row, marked ? 'annotated' : 'raw');
  const scene = <Scene key={row.id + ':' + marked} url={url} zoom={zoom} magnify={magnify} full={full} />;
  const nav = (
    <div className="row time g8">
      <button className="icon" disabled={busy} aria-label="Предыдущий кадр" onClick={() => move(-1)}>
        <Icon name="ChevronLeft" />
      </button>
      <button
        className="bare"
        aria-label={time.slice(11) + ', список распознаваний по времени'}
        onClick={() => open('times')}
      >
        {time.slice(11)}
        {down}
      </button>
      <button className="icon" disabled={busy} aria-label="Следующий кадр" onClick={() => move(1)}>
        <Icon name="ChevronRight" />
      </button>
    </div>
  );
  const tag = (
    <span className="idtag">
      <span className="idd">{dateLabel(time)} · </span>#{row.id}
    </span>
  );
  const assess = (
    <div className="row assess">
      <button
        disabled={!canWrite || busy || loading || !!error}
        className={!incorrect ? 'chosen' : ''}
        onClick={() => rate('correct')}
      >
        <Icon name="Check" />
        Верно<kbd>3</kbd>
      </button>
      <button
        disabled={!canWrite || busy || loading || !!error}
        className={incorrect ? 'bad' : ''}
        onClick={() => rate('incorrect')}
      >
        <Icon name="CircleAlert" />
        Есть ошибка<kbd>4</kbd>
      </button>
    </div>
  );
  const submit = (
    <button className="primary save" disabled={!canWrite || busy || loading || !!error} onClick={save}>
      Сохранить<span className="long"> оценку</span>
      <kbd>Enter</kbd>
    </button>
  );
  function step(label: string, value: number | null | undefined, isFree: boolean) {
    function set(n: number) {
      if (total == null || !Number.isFinite(n)) return;
      const v = Math.max(0, Math.min(total, Math.round(n)));
      edit({ expected_occupied_count: isFree ? total - v : v, expected_free_count: isFree ? v : total - v });
    }
    return (
      <div className="fieldgroup">
        <span>{label}</span>
        <div className="steps">
          <button
            className="icon"
            aria-label={'Уменьшить · ' + label}
            disabled={!value}
            onClick={() => set(Number(value) - 1)}
          >
            <Icon name="Minus" />
          </button>
          <input
            type="number"
            aria-label={label}
            min={0}
            max={total ?? undefined}
            value={value ?? ''}
            onChange={(e) => set(e.target.valueAsNumber)}
          />
          <button
            className="icon"
            aria-label={'Увеличить · ' + label}
            disabled={value === total}
            onClick={() => set(Number(value) + 1)}
          >
            <Icon name="Plus" />
          </button>
        </div>
      </div>
    );
  }
  const params = (e: React.MouseEvent<HTMLButtonElement>) => setPanel({ name: 'params', anchor: e.currentTarget });
  return (
    <>
      {full ? (
        <div className="fullview">
          {bar}
          <div className="mob mfull">
            <span>{camera}</span>
            <span>#{row.id}</span>
          </div>
          <div className="stage">{scene}</div>
          <div className="under">
            <div className="row">
              {nav}
              {tag}
              {ztools('mob')}
            </div>
            {canWrite && (
              <div className="row g16">
                {assess}
                {submit}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="workspace">
          {actionsHost && createPortal(<>
            <button type="button" className="shell-icon-button" onClick={back} aria-label="К списку распознаваний">
              <UiIcon name="list" />
            </button>
            <button type="button" className="shell-icon-button" disabled={failed} aria-label="Экспорт"
              onClick={(event) => open('export', event.currentTarget)}>
              <UiIcon name="file-archive" />
            </button>
          </>, actionsHost)}
          <div className="head">
            <h1>Проверка распознаваний</h1>
            <div className="btns g16">
              <button className="ghost" onClick={back}>
                <Icon name="ArrowLeft" />К списку
              </button>
              <button className="exportable" disabled={failed} onClick={(e) => open('export', e.currentTarget)}>
                <Icon name="Download" />
                Экспорт{down}
              </button>
            </div>
          </div>
          {filters}
          <div className="mainarea">
            <div className="viewer card">
              {bar}
              {scene}
              <div className="under">
                <div className="row g12">
                  {nav}
                  <div className="sep" />
                  {tag}
                </div>
                <div className="row right g8">
                  <button
                    aria-label={'В списки' + (count ? ' · ' + count : '')}
                    className={count ? 'chosen' : ''}
                    onClick={(e) => open('lists', e.currentTarget)}
                  >
                    <Icon name="Bookmark" />
                    <span className="listword">В списки{count ? ' · ' + count : ''}</span>
                  </button>
                </div>
              </div>
            </div>
            <div className="rail">
              <div className={'card statbox ' + (failed ? 'failure-result' : incorrect ? 'slim' : '')}>
                <div className="between">
                  <h2>Результат</h2>
                  <div className="meta">
                    <span className={'flag ' + (failed ? 'fail' : '')}>
                      <span className="dot" />
                      {status}
                    </span>
                    <button className="icon mob" aria-label="Параметры" onClick={params}>
                      <Icon name="Info" />
                    </button>
                  </div>
                </div>
                {failed ? (
                  <div className="recognition-alert">
                    <Icon name="CircleAlert" />
                    <div>
                      <strong>Ошибка обработки</strong>
                      <p>{row.error_message || row.error_code || 'Кадр недоступен'}</p>
                    </div>
                  </div>
                ) : (
                  <>
                    <Metrics row={row} />
                    <button
                      className="parking-toggle details"
                      aria-expanded={parking}
                      onClick={() => showParking(!parking)}
                    >
                      <Icon name="MapPin" />
                      <span className="grow">По парковкам</span>
                      <small>{row.zones.length}</small>
                      {down}
                    </button>
                    {parking && (
                      <div className="parking-breakdown">
                        {row.zones.map((z) => (
                          <section className="parking-stat" key={z.detection_run_id}>
                            <h3>
                              <Icon name="MapPin" />
                              Парковка {z.zone_id ?? '—'}
                            </h3>
                            <Metrics row={z} />
                          </section>
                        ))}
                      </div>
                    )}
                    {!row.complete && <small>Не все наблюдения по парковкам загружены.</small>}
                    <div className="col">
                      <div className="between confidence">
                        <span>Уверенность модели</span>
                        <b>{confidence(row)}</b>
                      </div>
                      <div className="track">
                        <div style={{ width: confidence(row) === '—' ? 0 : confidence(row) }} />
                      </div>
                    </div>
                  </>
                )}
                <button className="details" onClick={params}>
                  Параметры распознавания{down}
                </button>
              </div>
              {!failed && (
                <div className={'card eval ' + (incorrect ? 'editing' : '')}>
                  <div className="between">
                    <h2>Моя оценка</h2>
                    {!dirty && form.feedback_id && <span className="sm deep">Сохранено</span>}
                  </div>
                  {loading ? (
                    'Загрузка…'
                  ) : error ? (
                    <>
                      <span role="alert">{error}</span>
                      <button onClick={() => refresh(retry + 1)}>Повторить</button>
                    </>
                  ) : !canWrite ? (
                    <span>Нет прав для сохранения оценки</span>
                  ) : (
                    <>
                      {assess}
                      {form.rating === 'partially_correct' && <small>Сохранённая оценка · частично верно</small>}
                      {incorrect && (
                        <>
                          {total != null && (
                            <div className="row2">
                              {step('Ожидается занято', occupied, false)}
                              {step('Ожидается свободно', free, true)}
                            </div>
                          )}
                          <label className="fieldgroup">
                            Тип ошибки
                            <span className="select">
                              <select
                                value={form.error_type ?? ''}
                                onChange={(e) => edit({ error_type: e.target.value || null })}
                              >
                                <option value="">Не указан</option>
                                {Object.entries(errors).map(([k, v]) => (
                                  <option key={k} value={k}>
                                    {v}
                                  </option>
                                ))}
                              </select>
                              {down}
                            </span>
                          </label>
                        </>
                      )}
                      {!note && !form.comment && (
                        <button className="mob noteToggle link" onClick={() => showNote(true)}>
                          <Icon name="Plus" />
                          Комментарий
                        </button>
                      )}
                      <label className={'col comment ' + (!note && !form.comment ? 'folded' : '')}>
                        <span className="row g6">
                          Комментарий <small>(необязательно)</small>
                        </span>
                        <textarea
                          maxLength={4000}
                          placeholder="Добавьте комментарий…"
                          value={form.comment ?? ''}
                          onChange={(e) => edit({ comment: e.target.value })}
                        />
                      </label>
                      {submit}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          {!failed && (
            <div className="keyboard row">
              {[
                ['←', '→', 'Смена кадра'],
                ['1', '2', 'Режим просмотра'],
                ['3', '4', 'Оценка'],
                ['F', '', 'На весь экран'],
              ].map(([a, b, t], i) => (
                <span className={'row g6 ' + (i === 0 ? 'navkeys' : i === 3 ? 'lastkey' : '')} key={a}>
                  <kbd>{a}</kbd>
                  {b && <kbd>{b}</kbd>}
                  {t}
                </span>
              ))}
              <span className="grow" />
              <button className="ghost" onClick={() => setPanel({ name: 'keys' })}>
                <Icon name="Keyboard" />
                Все сочетания
              </button>
            </div>
          )}
        </div>
      )}
      {panel && (
        <Panel {...panel} close={() => setPanel(undefined)}>
          {panel.name === 'keys' ? (
            shortcuts.map(([k, t]) => (
              <div key={k} className="short">
                <span>{t}</span>
                <kbd>{k}</kbd>
              </div>
            ))
          ) : panel.name === 'params' ? (
            <>
              <div className="sub row">
                <Icon name="Video" />
                {camera}
              </div>
              {[
                ['Распознавание', '#' + row.id],
                ['Дата', dateLabel(time)],
                ['Время (МСК)', time.slice(11)],
                ['Модель', row.model_version || 'Не указана'],
                ['Уверенность модели', confidence(row)],
                ['Обработка', status],
              ].map(([k, v]) => (
                <div className="between" key={k}>
                  <span>{k}</span>
                  <b>{v}</b>
                </div>
              ))}
              <button
                onClick={() => {
                  setPanel(undefined);
                  details();
                }}
              >
                Подробности и история оценок
              </button>
            </>
          ) : (
            <>
              <form
                className="custom-zoom fieldgroup"
                onSubmit={(e) => {
                  e.preventDefault();
                  magnify(Number(new FormData(e.currentTarget).get('zoom')));
                  setPanel(undefined);
                }}
              >
                <label htmlFor="zoom-percent">Масштаб, %</label>
                <div className="row">
                  <input id="zoom-percent" name="zoom" type="number" min={100} defaultValue={zoom} required />
                  <button className="primary">Применить</button>
                </div>
              </form>
              <div className="list">
                {[100, 125, 150, 175, 200, 250, 300, 400, 600].map((n) => (
                  <button
                    className={'item ' + (zoom === n ? 'sel' : '')}
                    key={n}
                    onClick={() => {
                      magnify(n);
                      setPanel(undefined);
                    }}
                  >
                    {n === 100 ? 'Вписать · ' : ''}
                    {n}%
                  </button>
                ))}
              </div>
            </>
          )}
        </Panel>
      )}
    </>
  );
}
