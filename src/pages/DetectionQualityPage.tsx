import { useState } from 'react';
import type { DetectionRegistryFilters } from '@/api/analytics';
import { collections, type FeedbackRow } from '@/api/detectionCollections';
import { readIncorrectFeedbackPage, uniqueFeedbackRuns } from '@/api/incorrectFeedback';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Input, Select } from '@/components/UiKit';
import { useCursorRows } from '@/components/useCursorRows';
import DetectionResultReview, { canonicalId } from '@/components/DetectionResultReview';
import DetectionSelectionActions from '@/components/DetectionSelectionActions';
import { AdminRegistry } from '@/components/AdminRegistry';
import { confirmPendingChanges } from '@/router/pendingChanges';
import { collectionDate, CursorStatus, useDetectionCameraNames } from './DetectionListsPage';

const ratingLabels: Record<string, string> = { correct: 'Верно', partially_correct: 'Частично верно', incorrect: 'Неверно' };
const errorLabels: Record<string, string> = { false_positive_car: 'Ложное срабатывание', false_negative_car: 'Пропущен автомобиль',
  wrong_zone_assignment: 'Неверная зона', bad_lighting: 'Освещение', bad_camera_angle: 'Ракурс', calibration_problem: 'Калибровка', other: 'Другое' };

export default function DetectionQualityPage() {
  const [tab, setTab] = useState<'feedback' | 'incorrect'>('feedback');
  return <section className="page-stack">
    <h1>Качество</h1>
    <nav className="analytics-section-tabs" aria-label="Разделы качества">
      <Button variant={tab === 'feedback' ? 'primary' : 'ghost'} aria-pressed={tab === 'feedback'} onClick={async () => { if (await confirmPendingChanges()) setTab('feedback'); }}>Фидбек</Button>
      <Button variant={tab === 'incorrect' ? 'primary' : 'ghost'} aria-pressed={tab === 'incorrect'} onClick={async () => { if (await confirmPendingChanges()) setTab('incorrect'); }}>Ошибочные распознавания</Button>
    </nav>
    <QualityResults key={tab} feedback={tab === 'feedback'} />
  </section>;
}

type QualityFilters = Omit<DetectionRegistryFilters, 'cursor'> & { user_id?: number; detection_run_id?: number; error_type?: string; include_history?: boolean };

function QualityResults({ feedback }: { feedback: boolean }) {
  const partner = useSessionStore(state => state.currentPartnerId);
  const cameraNames = useDetectionCameraNames(partner);
  const [filters, setFilters] = useState<QualityFilters>({});
  const [active, setActive] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [filterError, setFilterError] = useState<string>();
  const [reviewRevision, setReviewRevision] = useState(0);
  const query = { ...filters, partner_id: partner };
  const result = useCursorRows<FeedbackRow>(JSON.stringify([feedback, query]), (cursor, signal) =>
    feedback || filters.rating ? collections.feedback({ ...query, cursor }, signal)
      : readIncorrectFeedbackPage((rating, next) => collections.feedback({ ...query, rating, cursor: next }, signal), cursor, signal, 50, filters.sort ?? 'desc'));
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
    <form className="section-panel analytics-filter-fields" onSubmit={async event => {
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
      setActive(undefined); setSelected(new Set());
      setFilters({ camera_id: value('camera'), zone_id: value('zone'), model_version: value('model'), rating: value('rating'),
        from, to,
          error_type: value('error'), user_id: value('user') ? Number(value('user')) : undefined,
          detection_run_id: value('detection') ? Number(value('detection')) : undefined, include_history: data.has('history'),
          sort: value('sort') === 'asc' ? 'asc' : undefined
        });
    }} onReset={async event => { event.preventDefault(); const form = event.currentTarget;
      if (!await confirmPendingChanges()) return;
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select').forEach(input => {
        if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = false;
        else input.value = '';
      });
      setFilterError(undefined); setActive(undefined); setSelected(new Set()); setFilters({});
    }}>
      <Input name="camera" type="number" min={1} max={2147483647} aria-label="ID камеры" placeholder="ID камеры" />
      <Input name="zone" type="number" min={1} max={2147483647} aria-label="ID зоны" placeholder="ID зоны" />
      <Input name="detection" type="number" min={1} max={2147483647} aria-label="ID распознавания" placeholder="ID распознавания" />
      <Input name="model" aria-label="Версия модели" placeholder="Версия модели" />
      <Select name="rating" aria-label="Оценка">
        <option value="">{feedback ? 'Все оценки' : 'Неверно и частично верно'}</option>
        {Object.entries(ratingLabels).filter(([key]) => feedback || key !== 'correct')
          .sort(([a], [b]) => Number(b === 'incorrect') - Number(a === 'incorrect'))
          .map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </Select>
      <Select name="sort" aria-label="Порядок оценок"><option value="">Сначала новые оценки</option><option value="asc">Сначала ранние оценки</option></Select>
      <label>Оценки с <Input name="from" type="datetime-local" aria-label="Начало периода оценок" /></label>
      <label>По <Input name="to" type="datetime-local" aria-label="Конец периода оценок" /></label>
      <>
        <Input name="user" type="number" min={1} max={2147483647} aria-label="ID автора" placeholder="ID автора" />
        <Select name="error" aria-label="Тип ошибки"><option value="">Все ошибки</option>
          {Object.entries(errorLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </Select>
        {feedback && <label><input type="checkbox" name="history" /> Включить предыдущие версии</label>}
      </>
      <Button type="submit">Применить</Button><Button type="reset" variant="ghost">Сбросить</Button>
      {filterError && <p className="notice error" role="alert">{filterError}</p>}
      {!active && <Button type="button" variant="ghost" disabled={result.loading} onClick={result.refresh}>Обновить</Button>}
    </form>
    <DetectionSelectionActions runs={runs.filter(run => selected.has(canonicalId(run)))} onClear={() => setSelected(new Set())} />
    {active && runs.some(run => canonicalId(run) === active) ? <DetectionResultReview active={active} onChange={id => {
      setActive(id);
      if (!id && reviewRevision) { setReviewRevision(0); result.refresh(); }
    }} runs={runs}
      more={result.cursor ? result.more : undefined} loading={result.loading} error={result.error} selected={selected} onToggle={toggle}
      onFeedbackSaved={() => setReviewRevision(value => value + 1)} extra={<RunFeedback key={`${active}:${reviewRevision}`} id={active} />} />
      : <AdminRegistry<FeedbackRow> registry={feedback ? 'quality-feedback' : 'quality-incorrect'} label="Реестр качества" rows={tableRows}
        identify={identify} filterKey={JSON.stringify(query)} loading={result.loading} error={result.error} more={result.cursor ? result.more : undefined} empty={empty}
        selected={new Set(tableRows.filter(row => selected.has(canonicalId(row.detection))).map(identify))}
        open={rowId => { const item = runForRow(rowId); if (item) setActive(canonicalId(item)); }}
        toggle={rowId => { const item = runForRow(rowId); if (item) toggle(canonicalId(item)); }}
        selectAll={checked => setSelected(checked ? new Set(runs.map(canonicalId)) : new Set())}
        columns={[
          { key: 'run', label: 'Распознавание', value: row => `#${canonicalId(row.detection)}` },
          { key: 'camera', label: 'Камера', value: row => cameraNames.get(row.detection.camera_id) ?? `#${row.detection.camera_id}` },
          { key: 'observed', label: 'Время распознавания', value: row => collectionDate(row.detection.started_at) },
          { key: 'model', label: 'Модель', value: row => row.detection.model_version ?? '—' },
          { key: 'rating', label: 'Оценка', value: row => row.rating ? ratingLabels[row.rating] ?? row.rating : '—' },
          { key: 'error', label: 'Тип ошибки', value: row => row.error_type ? errorLabels[row.error_type] ?? row.error_type : '—' },
          { key: 'comment', label: 'Комментарий', value: row => row.comment || '—' },
          { key: 'author', label: 'Автор', value: row => row.created_by_email ?? (row.created_by_user_id ? `#${row.created_by_user_id}` : '—') },
          { key: 'created', label: 'Время оценки', value: row => collectionDate(row.created_at) }
        ]} />}
    {(active || result.error || result.cursor) && <CursorStatus state={result} empty={empty} />}
  </>;
}

function RunFeedback({ id }: { id: string }) {
  const rows = useCursorRows(id, (cursor, signal) => collections.feedback({
    cursor, detection_run_id: Number(id), include_history: true
  }, signal));
  return <section className="page-stack">
    <h3>Все оценки распознавания</h3>
    {rows.rows.map((row: FeedbackRow) => <article className="section-panel" key={row.feedback_id}>
      <strong>{row.rating ? ratingLabels[row.rating] ?? row.rating : '—'}</strong>
      <p>{row.created_by_email ?? (row.created_by_user_id ? `#${row.created_by_user_id}` : '—')} · {collectionDate(row.created_at)}</p>
      {row.error_type && <p>{errorLabels[row.error_type] ?? row.error_type}</p>}
      {row.comment && <p>{row.comment}</p>}
      {(row.expected_occupied_count != null || row.expected_free_count != null) &&
        <p>Ожидалось занято {row.expected_occupied_count ?? '—'}, свободно {row.expected_free_count ?? '—'}</p>}
    </article>)}
    <CursorStatus state={rows} empty="Оценок пока нет." />
  </section>;
}
