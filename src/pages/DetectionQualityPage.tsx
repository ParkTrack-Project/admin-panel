import { useState } from 'react';
import { analyticsApi, type DetectionRegistryFilters, type DetectionRunDetail } from '@/api/analytics';
import { collections, type FeedbackRow } from '@/api/detectionCollections';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Input, Select } from '@/components/UiKit';
import { useCursorRows } from '@/components/useCursorRows';
import DetectionResultReview, { canonicalId } from '@/components/DetectionResultReview';
import { collectionDate, CursorStatus } from './DetectionListsPage';

const ratingLabels: Record<string, string> = { correct: 'Верно', partially_correct: 'Частично верно', incorrect: 'Неверно' };
const errorLabels: Record<string, string> = { false_positive_car: 'Ложное срабатывание', false_negative_car: 'Пропущен автомобиль',
  wrong_zone_assignment: 'Неверная зона', bad_lighting: 'Освещение', bad_camera_angle: 'Ракурс', calibration_problem: 'Калибровка', other: 'Другое' };

export default function DetectionQualityPage() {
  const [tab, setTab] = useState<'feedback' | 'incorrect'>('feedback');
  return <section className="page-stack">
    <h1>Качество</h1>
    <nav className="analytics-section-tabs" aria-label="Разделы качества">
      <Button variant={tab === 'feedback' ? 'primary' : 'ghost'} aria-pressed={tab === 'feedback'} onClick={() => setTab('feedback')}>Оценки</Button>
      <Button variant={tab === 'incorrect' ? 'primary' : 'ghost'} aria-pressed={tab === 'incorrect'} onClick={() => setTab('incorrect')}>Ошибочные распознавания</Button>
    </nav>
    <QualityResults key={tab} feedback={tab === 'feedback'} />
  </section>;
}

type QualityFilters = Omit<DetectionRegistryFilters, 'cursor'> & { user_id?: number; error_type?: string; include_history?: boolean };

function QualityResults({ feedback }: { feedback: boolean }) {
  const partner = useSessionStore(state => state.currentPartnerId);
  const [filters, setFilters] = useState<QualityFilters>(feedback ? {} : { rating: 'incorrect' });
  const [active, setActive] = useState<string>();
  const query = { ...filters, partner_id: partner };
  const result = useCursorRows<{ item: DetectionRunDetail; feedback?: FeedbackRow }>(JSON.stringify([feedback, query]), async (cursor, signal) => {
    if (feedback) {
      const page = await collections.feedback({ ...query, cursor }, signal);
      return { ...page, items: page.items.map(row => ({ item: row.detection, feedback: row })) };
    }
    const page = await analyticsApi.detectionRegistry({ ...query, cursor }, signal);
    return { ...page, items: page.items.map(item => ({ item, feedback: undefined })) };
  });
  const history = filters.include_history === true;
  return <>
    <form className="section-panel analytics-filter-fields" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const value = (key: string) => String(data.get(key) ?? '').trim() || undefined;
      const date = (key: string) => {
        const input = value(key);
        return input ? new Date(input).toISOString() : undefined;
      };
      setActive(undefined);
      setFilters({ camera_id: value('camera'), zone_id: value('zone'), model_version: value('model'), rating: value('rating'),
        from: date('from'), to: date('to'), ...(feedback && {
          error_type: value('error'), user_id: value('user') ? Number(value('user')) : undefined, include_history: data.has('history')
        }) });
    }} onReset={() => { setActive(undefined); setFilters(feedback ? {} : { rating: 'incorrect' }); }}>
      <Input name="camera" type="number" min={1} max={2147483647} aria-label="ID камеры" placeholder="ID камеры" />
      <Input name="zone" type="number" min={1} max={2147483647} aria-label="ID зоны" placeholder="ID зоны" />
      <Input name="model" aria-label="Версия модели" placeholder="Версия модели" />
      <Select name="rating" aria-label="Оценка">
        {feedback && <option value="">Все оценки</option>}
        {Object.entries(ratingLabels).filter(([key]) => feedback || key !== 'correct')
          .sort(([a], [b]) => Number(b === 'incorrect') - Number(a === 'incorrect'))
          .map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </Select>
      <label>С <Input name="from" type="datetime-local" aria-label={feedback ? 'Начало периода оценок' : 'Начало периода распознаваний'} /></label>
      <label>По <Input name="to" type="datetime-local" aria-label={feedback ? 'Конец периода оценок' : 'Конец периода распознаваний'} /></label>
      {feedback && <>
        <Input name="user" type="number" min={1} max={2147483647} aria-label="ID автора" placeholder="ID автора" />
        <Select name="error" aria-label="Тип ошибки"><option value="">Все ошибки</option>
          {Object.entries(errorLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </Select>
        <label><input type="checkbox" name="history" /> Включить предыдущие версии</label>
      </>}
      <Button type="submit">Применить</Button><Button type="reset" variant="ghost">Сбросить</Button>
    </form>
    {active ? <DetectionResultReview active={active} onChange={setActive} runs={result.rows.map(row => row.item)}
      more={result.cursor ? result.more : undefined} extra={<RunFeedback key={active} id={active} />} />
      : <div className="registry-table-scroll"><table className="registry-table">
        <thead><tr><th scope="col">Распознавание</th><th scope="col">Камера</th><th scope="col">Время распознавания</th><th scope="col">Модель</th>
          <th scope="col">Оценка</th>{feedback && <><th scope="col">Тип ошибки</th><th scope="col">Комментарий</th><th scope="col">Автор</th><th scope="col">Время оценки</th></>}</tr></thead>
        <tbody>{(feedback ? result.rows : [...new Map(result.rows.map(row => [canonicalId(row.item), row])).values()]).map(({ item, feedback: review }) => {
          const id = canonicalId(item);
          const rating = review?.rating ?? filters.rating;
          return <tr key={review?.feedback_id ?? id}>
            <th scope="row"><Button variant="ghost" onClick={() => setActive(id)}>#{id}</Button></th>
            <td>#{item.camera_id}</td><td>{collectionDate(item.started_at)}</td><td>{item.model_version ?? '—'}</td>
            <td>{rating ? ratingLabels[rating] ?? rating : '—'}</td>
            {feedback && <><td>{review?.error_type ? errorLabels[review.error_type] ?? review.error_type : '—'}</td><td>{review?.comment || '—'}</td>
              <td>{review?.created_by_email ?? (review?.created_by_user_id ? `#${review.created_by_user_id}` : '—')}</td>
              <td>{collectionDate(review?.created_at)}</td></>}
          </tr>;
        })}</tbody>
      </table></div>}
    <CursorStatus state={result} empty={history ? 'Версии оценок не найдены.' : 'Нет результатов по выбранным условиям.'} />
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
