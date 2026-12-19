import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { Camera } from '@/api/cameras';
import { pages, type DetectionList } from '@/api/detectionCollections';
import { routeQuery, useHashLocation } from '@/router/routes';
import { confirmPendingChanges, setConfirmedHash } from '@/router/pendingChanges';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import {
  dateLabel,
  defaults,
  frames,
  matches,
  observations,
  periodFor,
  readLists,
  readMembers,
  timestamp,
  type Observation,
  type Period,
} from './data';
import {
  CameraPicker,
  Check,
  down,
  FilterPicker,
  Icon,
  ListPicker,
  Panel,
  PeriodPicker,
  type Open,
  type PanelName,
} from './Controls';

import { Pagination, Records, Stream } from './Records';

import './reference.css';
import './workspace.css';

const Viewer = lazy(() => import('./Viewer'));
const Export = lazy(() => import('./Export'));

export default function Workspace({
  cameras,
  cameraId,
  choose,
  details,
  initialPeriod,
}: {
  cameras: Camera[];
  cameraId: number;
  choose: (id: number) => void;
  details: (id: string) => void;
  initialPeriod: Period;
}) {
  const [period, setPeriod] = useState(initialPeriod);
  const [filters, setFilters] = useState(defaults);
  const [members, setMembers] = useState(new Set<string>());
  const [rows, setRows] = useState<Observation[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [loading, load] = useState(true);
  const [error, fail] = useState('');
  const [revision, refresh] = useState(0);
  const [selection, select] = useState<string[]>([]);
  const hash = useHashLocation();
  const reviewing = routeQuery(hash).get('review') === '1';
  const [lastFrame, show] = useState<string>();
  const active = reviewing ? lastFrame : undefined;
  const [size, resize] = useState(10);
  const [number, go] = useState(1);
  const [targetPage, setTargetPage] = useState<number>();
  const [limit, extend] = useState(10);
  const [panel, setPanel] = useState<{ name: PanelName; anchor?: HTMLElement }>();
  const [lists, setLists] = useState<DetectionList[]>([]);
  const [listError, listFail] = useState('');
  const [listVersion, reloadLists] = useState(0);
  const membershipVersion = filters.lists.length ? listVersion : 0;
  const [count, setCount] = useState(0);
  const request = useRef<AbortController>();
  const pending = useRef<'next' | 'last'>();
  useEffect(() => {
    if (!reviewing) {
      pending.current = undefined;
      setPanel(undefined);
    }
  }, [reviewing]);
  const camera = cameras.find((c) => c.camera_id === cameraId)!;
  const title = '№ ' + cameraId + ' · ' + camera.title;
  const records = useMemo(() => frames(rows).filter((row) => matches(row, filters, members)), [rows, filters, members]);
  const current = records.find((r) => r.id === active);
  const selected = records.filter((r) => selection.includes(r.id));
  const page = size ? Math.min(number, Math.max(1, Math.ceil(records.length / size))) : 1;
  const visible = size ? records.slice((page - 1) * size, page * size) : records.slice(0, limit);
  const complete = !cursor && !loading && !error;
  const checked = !!visible.length && visible.every((r) => selection.includes(r.id));
  const open: Open = (name, anchor) => setPanel({ name, anchor });
  const close = () => setPanel(undefined);
  const date = periodFor();
  const today = period.from === date.from && period.to === date.to && !period.all;
  const label = period.all
    ? 'Всё время'
    : today
      ? 'Сегодня, ' + dateLabel(date.from, true)
      : dateLabel(period.from, true) + ' – ' + dateLabel(period.to, true);
  const n = Object.values(filters).filter((v) => (Array.isArray(v) ? v.length : v)).length;
  const dates = period.all || period.from.slice(0, 10) !== period.to.slice(0, 10);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    load(true);
    fail('');
    setCursor(undefined);
    setRows([]);
    setTargetPage(undefined);
    select([]);
    go(1);
    extend(10);
    pending.current = undefined;
    Promise.all([
      observations(cameraId, period, undefined, controller.signal),
      readMembers(filters.lists, controller.signal),
    ])
      .then(([result, ids]) => {
        if (controller.signal.aborted) return;
        setRows(result.items);
        setCursor(result.next_cursor ?? undefined);
        setMembers(ids);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) load(false);
      });
    return () => controller.abort();
  }, [cameraId, period, revision, filters.lists, membershipVersion]);
  useEffect(() => {
    const ctrl = new AbortController();
    setCount(0);
    if (active)
      readLists(ctrl.signal, active)
        .then((items) => {
          if (!ctrl.signal.aborted) setCount(items.length);
        })
        .catch(() => {});
    return () => ctrl.abort();
  }, [active, listVersion]);
  useEffect(() => {
    if (panel?.name !== 'lists' && panel?.name !== 'filters') return;
    const ctrl = new AbortController();
    listFail('');
    readLists(ctrl.signal)
      .then((items) => {
        if (!ctrl.signal.aborted) setLists(items);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) listFail(e.message);
      });
    return () => ctrl.abort();
  }, [panel]);
  async function more() {
    const signal = request.current?.signal;
    if (!cursor || loading || !signal || signal.aborted) return;
    load(true);
    fail('');
    try {
      const result = await observations(cameraId, period, cursor, signal);
      if (signal.aborted) return;
      if (result.next_cursor === cursor) throw new Error('Повторный курсор истории');
      setRows((previous) => [...previous, ...result.items]);
      setCursor(result.next_cursor ?? undefined);
    } catch (e) {
      if (!signal.aborted) fail(String(e));
    } finally {
      if (!signal.aborted) load(false);
    }
  }
  useEffect(() => {
    if (loading || error) return;
    if (targetPage && size) {
      if (cursor && records.length < targetPage * size) {
        void more();
        return;
      }
      const last = Math.max(1, Math.ceil(records.length / size));
      if (targetPage > last) useFeedbackStore.getState().info('Последняя страница — ' + last);
      go(Math.min(targetPage, last));
      setTargetPage(undefined);
      document.getElementById('admin-main')?.scrollTo(0, 0);
      return;
    }
    if (pending.current) {
      const next = records[records.findIndex((r) => r.id === active) + 1];
      if (cursor && (pending.current === 'last' || !next)) {
        void more();
        return;
      }
      const target = pending.current === 'last' ? records.at(-1) : (next ?? records[0]);
      show(target?.id);
      if (target && size) go(Math.floor(records.indexOf(target) / size) + 1);
      pending.current = undefined;
    } else if (
      cursor &&
      (!records.length || (size && records.length < number * size) || (current && !current.complete))
    )
      void more();
    else if (reviewing && !current) show(records[0]?.id);
  }, [loading, error, cursor, records, active, current, reviewing, number, size, targetPage]);
  async function navigate(id?: string) {
    close();
    if (id !== active && !(await confirmPendingChanges())) return;
    pending.current = undefined;
    setTargetPage(undefined);
    if (id) show(id);
    if (Boolean(id) !== reviewing) {
      const params = routeQuery(hash);
      if (id) params.set('review', '1');
      else params.delete('review');
      setConfirmedHash(hash.split('?')[0] + '?' + params);
    }
    if (id && size) go(Math.floor(records.findIndex((r) => r.id === id) / size) + 1);
    document.getElementById('admin-main')?.scrollTo(0, 0);
  }
  async function move(delta: number) {
    if (loading || !current || !(await confirmPendingChanges())) return;
    const index = records.indexOf(current) + delta;
    if (cursor && (index < 0 || index >= records.length)) {
      pending.current = index < 0 ? 'last' : 'next';
      void more();
      return;
    }
    const next = (index + records.length) % records.length;
    show(records[next].id);
    if (size) go(Math.floor(next / size) + 1);
  }
  async function apply(change: () => void) {
    close();
    if (!(await confirmPendingChanges())) return;
    change();
    setTargetPage(undefined);
    go(1);
    extend(10);
    select([]);
  }
  async function entire(signal: AbortSignal) {
    if (error) throw new Error(error);
    if (complete) return records;
    const all = await pages((c) => observations(cameraId, period, c, signal), signal);
    return frames(all).filter((r) => matches(r, filters, members));
  }
  const controls = (
    <div className={current ? 'row filters' : 'list-controls'}>
      <button className="cam" aria-label={title + ', выбор камеры'} onClick={(e) => open('camera', e.currentTarget)}>
        <Icon name="Video" />
        <span>{title}</span>
        {down}
      </button>
      <button
        className="periodbtn"
        aria-label={label + ', выбор периода'}
        onClick={(e) => open('period', e.currentTarget)}
      >
        <Icon name="CalendarDays" />
        <span>{label}</span>
        {down}
      </button>
      <div className="list-filter-actions">
        <button className={'filterbtn ' + (n ? 'chosen' : '')} onClick={(e) => open('filters', e.currentTarget)}>
          <Icon name="SlidersHorizontal" />
          <span>Фильтры{n ? ' · ' + n : ''}</span>
        </button>
        {(n > 0 || !today) && (
          <button
            className="link"
            aria-label="Сбросить фильтры"
            onClick={() =>
              apply(() => {
                setFilters(defaults);
                setPeriod(periodFor());
              })
            }
          >
            <Icon name="X" />
            <span className="desktop">Сбросить</span>
          </button>
        )}
      </div>
      {!current && (
        <>
          <div className="list-select">
            <label className="all-records">
              <Check
                label="Выбрать все видимые распознавания"
                checked={checked}
                mixed={!checked && visible.some((row) => selection.includes(row.id))}
                disabled={!visible.length}
                change={(on) =>
                  select(
                    on
                      ? [...new Set([...selection, ...visible.map((r) => r.id)])]
                      : selection.filter((id) => !visible.some((row) => row.id === id)),
                  )
                }
              />
              <span>Выбрать всё</span>
            </label>
            {!!selected.length && (
              <button aria-label="В списки" className="icon" onClick={(e) => open('lists', e.currentTarget)}>
                <Icon name="Bookmark" />
              </button>
            )}
          </div>
          <button
            className="list-export"
            aria-label="Экспорт"
            disabled={!records.length || loading}
            onClick={(e) => open('export', e.currentTarget)}
          >
            <Icon name="Download" />
            <span>Экспорт</span>
          </button>
        </>
      )}
    </div>
  );
  const table = (
    <Records
      rows={panel?.name === 'times' ? records : visible}
      current={current?.id}
      selected={selection}
      check={select}
      select={navigate}
      dates={dates}
    />
  );
  return (
    <div className="recognitions-ui">
      {error && (
        <div role="alert" className="sub">
          {error} <button onClick={() => (cursor ? more() : refresh(revision + 1))}>Повторить</button>
        </div>
      )}
      {current ? (
        <Suspense fallback={<span role="status">Загрузка кадра…</span>}>
          <Viewer
            row={current}
            camera={title}
            count={count}
            filters={controls}
            back={() => navigate()}
            details={() => details(current.id)}
            open={async (name, anchor) => {
              if (name === 'lists' && filters.lists.length && !(await confirmPendingChanges())) return;
              open(name, anchor);
            }}
            overlay={!!panel}
            move={move}
            saved={(rating) =>
              setRows((prev) =>
                prev.map((r) =>
                  String(r.canonical_detection_run_id ?? r.detection_run_id) === current.id
                    ? { ...r, my_rating: rating }
                    : r,
                ),
              )
            }
          />
        </Suspense>
      ) : (
        <div className="workspace records records-page">
          <div className="list-heading">
            <h1>Распознавания</h1>
          </div>
          {controls}
          <section className="card recognitions-table" aria-label="Список распознаваний">
            <div className="table-summary">
              <div className="summary-label">
                <strong>Список распознаваний</strong>
                <small className="found-count">
                  {complete ? 'Найдено' : 'Загружено'} · {records.length}
                </small>
              </div>
              {!!selected.length && (
                <div className="selection-toolbar">
                  <strong>Выбрано · {selected.length}</strong>
                  <button className="icon" aria-label="Снять выделение" onClick={() => select([])}>
                    <Icon name="X" />
                  </button>
                </div>
              )}
            </div>
            <div className="list">
              {records.length
                ? table
                : complete && <div className="empty">Нет распознаваний по выбранным условиям</div>}
              {loading && !targetPage && <span role="status">Загрузка…</span>}
              {!size && !error && (limit < records.length || cursor) && (
                <Stream
                  busy={loading}
                  more={() => {
                    if (limit >= records.length) void more();
                    extend(limit + 10);
                  }}
                />
              )}
            </div>
            {targetPage && (
              <div className="page-progress">
                <span role="status">Переход на страницу {targetPage} · загружено кадров {records.length}</span>
                <button type="button" onClick={() => setTargetPage(undefined)}>Отменить</button>
              </div>
            )}
            <Pagination
              size={size}
              resize={(v) => {
                setTargetPage(undefined);
                resize(v);
                go(1);
                extend(10);
              }}
              page={page}
              visit={(p) => {
                if (!Number.isSafeInteger(p) || p < 1) return;
                if (cursor && p * size > records.length) {
                  setTargetPage(p);
                  return;
                }
                setTargetPage(undefined);
                go(p);
                document.getElementById('admin-main')?.scrollTo(0, 0);
              }}
              length={size ? records.length : visible.length}
              more={!!cursor}
              busy={loading}
            />
          </section>
        </div>
      )}
      {panel && (
        <Panel {...panel} close={close}>
          {panel.name === 'camera' && (
            <CameraPicker cameras={cameras} current={cameraId} choose={(id) => apply(() => choose(id))} />
          )}
          {panel.name === 'period' && <PeriodPicker period={period} apply={(p) => apply(() => setPeriod(p))} />}
          {panel.name === 'filters' && (
            <FilterPicker lists={lists} value={filters} apply={(f) => apply(() => setFilters(f))} />
          )}
          {panel.name === 'lists' && (
            <ListPicker
              ids={current ? [current.id] : selected.map((r) => r.id)}
              single={!!current}
              lists={lists}
              close={close}
              saved={() => {
                close();
                reloadLists(listVersion + 1);
                useFeedbackStore.getState().success('Списки сохранены');
              }}
            />
          )}
          {(panel.name === 'filters' || panel.name === 'lists') && listError && <span role="alert">{listError}</span>}
          {panel.name === 'times' && (
            <>
              <div className="between">
                <b>{title}</b>
                <small>{label}</small>
              </div>
              <div className="list">
                {table}
                {cursor && (
                  <button disabled={loading} onClick={more}>
                    Загрузить ещё
                  </button>
                )}
              </div>
            </>
          )}
          {(panel.name === 'export' || panel.name === 'download') && (
            <Suspense fallback="Загрузка…">
              <Export
                download={panel.name === 'download'}
                current={current}
                selected={selected}
                records={records}
                camera={title}
                entire={entire}
                close={close}
              />
            </Suspense>
          )}
        </Panel>
      )}
    </div>
  );
}
