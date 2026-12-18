import { lazy, Suspense, useCallback, useId, useRef, useState } from 'react';
import type { DetectionRegistryFilters } from '@/api/analytics';
import { collections, type FeedbackRow } from '@/api/detectionCollections';
import { readIncorrectFeedbackPage, uniqueFeedbackRuns } from '@/api/incorrectFeedback';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, DataState, Field, Input, Select, StatusPill } from '@/components/UiKit';
import { collectionError, useCursorRows } from '@/components/useCursorRows';
import { canonicalId } from '@/api/detectionHistory';
import DetectionSelectionActions from '@/components/DetectionSelectionActions';
import { AdminRegistry } from '@/components/AdminRegistry';
import { confirmPendingChanges } from '@/router/pendingChanges';
import { collectionDate, CursorStatus, useDetectionCameraNames } from '@/components/DetectionRegistrySupport';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { routeHref } from '@/router/routes';
import { contextReadSignal } from '@/api/http';
import { UiIcon } from '@/components/UiIcon';
import { closeDisclosureOnEscape } from '@/utils/focus';

const DetectionResultReview = lazy(() => import('@/components/DetectionResultReview'));

const ratingLabels: Record<string, string> = { correct: 'Верно', partially_correct: 'Частично верно', incorrect: 'Неверно' };
const errorLabels: Record<string, string> = { false_positive_car: 'Ложное срабатывание', false_negative_car: 'Пропущен автомобиль',
  wrong_zone_assignment: 'Неверная зона', bad_lighting: 'Освещение', bad_camera_angle: 'Ракурс', calibration_problem: 'Калибровка', other: 'Другое' };

export default function DetectionQualityPage() {
  const [tab, setTab] = useState<'feedback' | 'incorrect'>('feedback');
  return <section className="page-stack quality-page">
    <div className="page-heading"><div><h1>Качество распознавания</h1>
      <p>{tab === 'feedback' ? 'Обратная связь по камерам и моделям' : 'Распознавания с частичной или отрицательной оценкой'}</p></div></div>
    <nav className="analytics-section-tabs" aria-label="Разделы качества">
      <Button variant={tab === 'feedback' ? 'primary' : 'ghost'} aria-pressed={tab === 'feedback'} onClick={async () => { if (await confirmPendingChanges()) setTab('feedback'); }}>Фидбек</Button>
      <Button variant={tab === 'incorrect' ? 'primary' : 'ghost'} aria-pressed={tab === 'incorrect'} onClick={async () => { if (await confirmPendingChanges()) setTab('incorrect'); }}>Ошибочные распознавания</Button>
    </nav>
    <QualityResults key={tab} feedback={tab === 'feedback'} />
  </section>;
}

type QualityFilters = Omit<DetectionRegistryFilters, 'cursor'> & { user_id?: number; detection_run_id?: number; error_type?: string; include_history?: boolean; is_read?: boolean };

function FeedbackAuthor({ row }: { row: FeedbackRow }) {
  const self = useSessionStore(state => state.user?.user_id);
  const name = row.created_by_name || row.created_by_email || (row.created_by_user_id ? `#${row.created_by_user_id}` : '—');
  return row.created_by_user_id ? <a href={row.created_by_user_id === self ? routeHref('profile') : routeHref('users', { userId: String(row.created_by_user_id) })}>{name}</a> : <>{name}</>;
}

function useFeedbackActions(refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef(false);
  async function act(ids: number[], action: 'read' | 'unread' | 'delete') {
    if (pending.current || !ids.length) return ids;
    pending.current = true;
    const signal = contextReadSignal();
    setBusy(true); setError(undefined);
    const failed: number[] = [];
    try {
      if (action === 'delete' && !await useFeedbackStore.getState().confirm({
        title: 'Удалить выбранные оценки?', message: `Будет удалено оценок: ${ids.length}. Это действие нельзя отменить.`,
        confirmLabel: 'Удалить', cancelLabel: 'Отмена', tone: 'danger'
      })) return ids;
      for (let offset = 0; offset < ids.length; offset += 1000) {
        if (signal.aborted) return ids;
        const batch = ids.slice(offset, offset + 1000);
        try {
          if (action === 'delete') await collections.deleteFeedback(batch);
          else await collections.setFeedbackRead(batch, action === 'read');
        } catch (err) { failed.push(...batch); setError(collectionError(err)); }
      }
      if (signal.aborted) return ids;
      refresh();
      if (!failed.length) useFeedbackStore.getState().success('Оценки обновлены.');
      return failed;
    } finally { pending.current = false; setBusy(false); }
  }
  return { act, busy, error };
}

function InboxActions({ ids, act, busy }: { ids: number[]; act: (action: 'read' | 'unread' | 'delete') => void; busy: boolean }) {
  return <div className="row" style={{ flexWrap: 'wrap' }}>
    <Button variant="outline" disabled={busy || !ids.length} onClick={() => act('read')}>Пометить прочитанным</Button>
    <Button variant="outline" disabled={busy || !ids.length} onClick={() => act('unread')}>Пометить непрочитанным</Button>
    <Button variant="danger" disabled={busy || !ids.length} onClick={() => act('delete')}>Удалить</Button>
  </div>;
}

function QualityResults({ feedback }: { feedback: boolean }) {
  const partner = useSessionStore(state => state.currentPartnerId);
  const cameraNames = useDetectionCameraNames(partner);
  const [filters, setFilters] = useState<QualityFilters>({});
  const [active, setActive] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [selectedFeedback, setSelectedFeedback] = useState<Set<number>>(() => new Set());
  const [activeFeedback, setActiveFeedback] = useState<number>();
  const [filterError, setFilterError] = useState<string>();
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const onComparisonChange = useCallback((open: boolean) => {
    setComparisonOpen(open);
    if (open) setFiltersExpanded(false);
  }, []);
  const filterFormId = useId();
  const [reviewRevision, setReviewRevision] = useState(0);
  const registryDirty = useRef(false);
  const query = { ...filters, partner_id: partner };
  const result = useCursorRows<FeedbackRow>(JSON.stringify([feedback, query]), (cursor, signal) =>
    feedback || filters.rating ? collections.feedback({ ...query, cursor }, signal)
      : readIncorrectFeedbackPage((rating, next) => collections.feedback({ ...query, rating, cursor: next }, signal), cursor, signal, 50, filters.sort ?? 'desc'));
  const inbox = useFeedbackActions(result.refresh);
  const history = filters.include_history === true;
  const unique = uniqueFeedbackRuns(result.rows);
  const runs = unique.map(row => row.detection);
  const tableRows = feedback ? result.rows : unique;
  const identify = (row: FeedbackRow) => Number(row.feedback_id ?? canonicalId(row.detection));
  const runForRow = (rowId: number) => tableRows.find(row => identify(row) === rowId)?.detection;
  const empty = history ? 'Версии оценок не найдены.' : 'Нет результатов по выбранным условиям.';
  function toggle(id: string) {
    setSelected(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  return <>
    <div className="quality-filter-panel" data-review={Boolean(active) || comparisonOpen}>
      <Button type="button" variant="outline" className="quality-filter-toggle" aria-controls={filterFormId}
        aria-expanded={filtersExpanded} onClick={() => setFiltersExpanded(value => !value)}>
        <UiIcon name="chevron-down" /> {filtersExpanded ? 'Скрыть фильтры' : 'Фильтры'}
        {Object.entries(filters).some(([key, value]) => key === 'include_history' ? value === true :
          value !== undefined && value !== null && value !== '') && <span className="small">Заданы</span>}
      </Button>
    <form id={filterFormId} className="section-panel analytics-filter-fields quality-filter-form"
      onInvalidCapture={event => {
        if (!(event.target instanceof HTMLElement)) return;
        const disclosure = event.target.closest('details');
        if (disclosure) disclosure.open = true;
      }}
      data-expanded={filtersExpanded} autoComplete="off" onSubmit={async event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const value = (key: string) => String(data.get(key) ?? '').trim() || undefined;
      const date = (key: string) => {
        const input = value(key);
        return input ? new Date(input).toISOString() : undefined;
      };
      const from = date('from'), to = date('to');
      if (from && to && from > to) { setFilterError('Начало периода должно быть не позже конца.'); return; }
      if (!await confirmPendingChanges()) return;
      setFilterError(undefined);
      setFiltersExpanded(false);
      setActive(undefined); setActiveFeedback(undefined); setSelected(new Set()); setSelectedFeedback(new Set());
      setFilters({ camera_id: value('camera'), zone_id: value('zone'), model_version: value('model'), rating: value('rating'),
        from, to,
          error_type: value('error'), user_id: value('user') ? Number(value('user')) : undefined,
          detection_run_id: value('detection') ? Number(value('detection')) : undefined, include_history: data.has('history'),
          sort: value('sort') === 'asc' ? 'asc' : undefined,
          is_read: feedback && value('read') ? value('read') === 'true' : undefined
        });
    }} onReset={async event => { event.preventDefault(); const form = event.currentTarget;
      if (!await confirmPendingChanges()) return;
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select').forEach(input => {
        if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = false;
        else input.value = '';
      });
      setFilterError(undefined); setActive(undefined); setActiveFeedback(undefined); setSelected(new Set()); setSelectedFeedback(new Set()); setFilters({});
    }}>
      <Field label="ID камеры"><Input name="camera" type="number" min={1} max={2147483647} placeholder="Например, 12" /></Field>
      <Field label="Версия модели"><Input name="model" placeholder="Например, v1" /></Field>
      <Field label="Оценка"><Select name="rating" aria-label="Оценка">
        <option value="">{feedback ? 'Все оценки' : 'Неверно и частично верно'}</option>
        {Object.entries(ratingLabels).filter(([key]) => feedback || key !== 'correct')
          .sort(([a], [b]) => Number(b === 'incorrect') - Number(a === 'incorrect'))
          .map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </Select></Field>
      <Field label="Тип ошибки"><Select name="error" aria-label="Тип ошибки"><option value="">Все ошибки</option>
          {Object.entries(errorLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </Select></Field>
      {feedback && <Field label="Прочитанность"><Select name="read" aria-label="Прочитанность"><option value="">Все сообщения</option><option value="false">Непрочитанные</option><option value="true">Прочитанные</option></Select></Field>}
      <details className="quality-advanced-filters" onKeyDown={closeDisclosureOnEscape}>
        <summary><UiIcon name="chevron-down" /> Дополнительные фильтры
          {[filters.zone_id, filters.detection_run_id, filters.from, filters.to, filters.user_id, filters.sort, filters.include_history].some(Boolean) && <span className="status-pill status-info">Заданы</span>}
        </summary>
        <div className="quality-advanced-fields">
          <Field label="ID зоны"><Input name="zone" type="number" min={1} max={2147483647} placeholder="Например, 3" /></Field>
          <Field label="ID распознавания"><Input name="detection" type="number" min={1} max={2147483647} placeholder="Например, 124" /></Field>
          <Field label="ID автора"><Input name="user" type="number" min={1} max={2147483647} placeholder="Например, 9" /></Field>
          <Field label="Оценки с"><Input name="from" type="datetime-local" aria-label="Начало периода оценок" /></Field>
          <Field label="Оценки по"><Input name="to" type="datetime-local" aria-label="Конец периода оценок" /></Field>
          <Field label="Порядок оценок"><Select name="sort" aria-label="Порядок оценок"><option value="">Сначала новые оценки</option><option value="asc">Сначала ранние оценки</option></Select></Field>
          {feedback && <label className="quality-filter-history"><input type="checkbox" name="history" /> Включить предыдущие версии оценок</label>}
        </div>
      </details>
      <div className="quality-filter-actions">
        <Button type="submit">Применить</Button><Button type="reset" variant="ghost">Сбросить</Button>
        {!active && <Button type="button" variant="ghost" disabled={result.loading} onClick={result.refresh}>Обновить</Button>}
      </div>
      {filterError && <p className="notice error" role="alert">{filterError}</p>}
    </form>
    </div>
    {feedback && !active && selectedFeedback.size > 0 && <div className="section-panel page-stack">
      <span>Выбрано сообщений: {selectedFeedback.size}</span>
      <InboxActions ids={[...selectedFeedback]} busy={inbox.busy} act={async action => setSelectedFeedback(new Set(await inbox.act([...selectedFeedback], action)))} />
      <Button variant="ghost" onClick={() => setSelectedFeedback(new Set())}>Снять выделение</Button>
    </div>}
    {inbox.error && <p role="alert" className="notice error">{inbox.error}</p>}
    <DetectionSelectionActions runs={runs.filter(run => selected.has(canonicalId(run)))} onClear={() => setSelected(new Set())} onRemove={toggle}
      comparisonOpen={comparisonOpen} onComparisonChange={onComparisonChange} />
    {active && runs.some(run => canonicalId(run) === active) ? <Suspense fallback={<DataState tone="loading">Загрузка просмотра…</DataState>}><DetectionResultReview active={active} onChange={id => {
      setActive(id);
      setActiveFeedback(undefined);
      if (!id && (reviewRevision || registryDirty.current)) { setReviewRevision(0); registryDirty.current = false; result.refresh(); }
    }} runs={runs}
      more={result.cursor ? result.more : undefined} loading={result.loading} error={result.error} selected={selected} onToggle={toggle}
      onFeedbackSaved={() => setReviewRevision(value => value + 1)} extra={<RunFeedback key={`${active}:${reviewRevision}`} id={active} activeFeedback={activeFeedback} onChanged={() => { registryDirty.current = true; }} />} /></Suspense>
      : <AdminRegistry<FeedbackRow> registry={feedback ? 'quality-feedback' : 'quality-incorrect'} label="Реестр качества" rows={tableRows}
        identify={identify} filterKey={JSON.stringify(query)} loading={result.loading} error={result.error} more={result.cursor ? result.more : undefined} empty={empty}
        busy={inbox.busy} unread={row => feedback && row.is_read === false}
        open={rowId => { const item = runForRow(rowId); if (item) { setFiltersExpanded(false); setActive(canonicalId(item)); setActiveFeedback(feedback ? rowId : undefined); } }}
        selection={{
          ids: feedback ? selectedFeedback : new Set(tableRows.filter(row => selected.has(canonicalId(row.detection))).map(identify)),
          onToggle: (rowId, checked) => { if (feedback) setSelectedFeedback(previous => { const next = new Set(previous); if (checked) next.add(rowId); else next.delete(rowId); return next; }); else { const item = runForRow(rowId); if (item) toggle(canonicalId(item)); } },
          onSelectAll: checked => feedback ? setSelectedFeedback(checked ? new Set(tableRows.map(identify)) : new Set()) : setSelected(checked ? new Set(runs.map(canonicalId)) : new Set())
        }}
        columns={[
          { key: 'run', label: 'Распознавание', value: row => `#${canonicalId(row.detection)}` },
          { key: 'camera', label: 'Камера', value: row => (cameraNames.get(row.detection.camera_id) ?? 'Камера') + ' · #' + row.detection.camera_id },
          ...(feedback ? [{ key: 'feedback-id', label: 'ID оценки', value: (row: FeedbackRow) => row.feedback_id == null ? '—' : '#' + row.feedback_id }] : []),
          { key: 'observed', label: 'Время распознавания', value: row => collectionDate(row.detection.started_at) },
          { key: 'model', label: 'Модель', value: row => row.detection.model_version ?? '—' },
          { key: 'rating', label: 'Оценка', value: row => row.rating ? <StatusPill tone={row.rating === 'correct' ? 'success' : row.rating === 'incorrect' ? 'error' : row.rating === 'partially_correct' ? 'warning' : 'neutral'}>{ratingLabels[row.rating] ?? row.rating}</StatusPill> : '—' },
          { key: 'error', label: 'Тип ошибки', value: row => row.error_type ? errorLabels[row.error_type] ?? row.error_type : '—' },
          { key: 'comment', label: 'Комментарий', value: row => row.comment || '—' },
          { key: 'author', label: 'Автор', value: row => <FeedbackAuthor row={row} /> },
          ...(feedback ? [{ key: 'read', label: 'Статус', value: (row: FeedbackRow) => row.is_read == null ? '—' : <StatusPill tone={row.is_read ? 'neutral' : 'info'}>{row.is_read ? 'Прочитано' : 'Непрочитано'}</StatusPill> }] : []),
          { key: 'created', label: 'Время оценки', value: row => collectionDate(row.created_at) }
        ]} />}
    {(result.error || (!active && result.cursor)) && <CursorStatus state={result} empty={empty} />}
  </>;
}

function RunFeedback({ id, activeFeedback, onChanged }: { id: string; activeFeedback?: number; onChanged: () => void }) {
  const rows = useCursorRows<FeedbackRow>(id, (cursor, signal) => collections.feedback({
    cursor, detection_run_id: Number(id), include_history: true
  }, signal));
  const actions = useFeedbackActions(() => { rows.refresh(); onChanged(); });
  return <section className="page-stack">
    <h3>История оценок этого распознавания</h3>
    {actions.error && <p className="notice error" role="alert">{actions.error}</p>}
    {rows.rows.map((row: FeedbackRow) => <article className="section-panel" key={row.feedback_id} data-selected={Number(row.feedback_id) === activeFeedback || undefined}>
      <strong>{row.rating ? ratingLabels[row.rating] ?? row.rating : '—'}</strong>
      <p><FeedbackAuthor row={row} /> · {collectionDate(row.created_at)}{row.is_read === false && <strong> · Непрочитано</strong>}</p>
      {row.error_type && <p>{errorLabels[row.error_type] ?? row.error_type}</p>}
      {row.comment && <p>{row.comment}</p>}
      {(row.expected_occupied_count != null || row.expected_free_count != null) &&
        <p>Ожидалось занято {row.expected_occupied_count ?? '—'}, свободно {row.expected_free_count ?? '—'}</p>}
      {row.feedback_id != null && <InboxActions ids={[Number(row.feedback_id)]} busy={actions.busy} act={action => void actions.act([Number(row.feedback_id)], action)} />}
    </article>)}
    <CursorStatus state={rows} empty="Оценок пока нет." />
  </section>;
}
