import type { DetectionRegistryFilters } from '@/api/analytics';
import { useState } from 'react';
import { Button, Field, Input, Select } from './UiKit';

export default function DetectionRegistryControls({ canSeeRatings, onApply }: {
  canSeeRatings: boolean; onApply: (filters: DetectionRegistryFilters, allHistory?: boolean) => void;
}) {
  const ratings = [['correct', 'Верно'], ['partially_correct', 'Частично верно'], ['incorrect', 'Неверно']];
  const [error, setError] = useState<string>();
  return <details>
    <summary>Фильтры распознаваний</summary>
    <form className="analytics-filter-fields" onReset={() => { setError(undefined); onApply({}); }} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const value = (key: string) => String(form.get(key) ?? '').trim() || undefined;
      const number = (key: string) => value(key) === undefined ? undefined : Number(value(key));
      const availability = (key: string) => value(key) === undefined ? undefined : value(key) === 'true';
      const allHistory = form.has('allHistory');
      const from = !allHistory && value('from') ? new Date(value('from')!).toISOString() : undefined;
      const to = !allHistory && value('to') ? new Date(value('to')!).toISOString() : undefined;
      const min = number('min'), max = number('max');
      if (min !== undefined && max !== undefined && min > max) { setError('Минимальная уверенность должна быть не больше максимальной.'); return; }
      if (from && to && from > to) { setError('Начало периода должно быть не позже конца.'); return; }
      setError(undefined);
      onApply({
        status: value('status'), zone_id: number('zone'), model_version: value('model'),
        from, to, confidence_min: min, confidence_max: max, rating: value('rating'),
        my_rating: value('mine'), has_raw_snapshot: availability('raw'), has_labels: availability('labels'),
        sort: value('sort') === 'asc' ? 'asc' : undefined
      }, allHistory);
    }}>
      <Field label="Зона"><Input name="zone" aria-label="ID зоны" type="number" min={1} max={2147483647} /></Field>
      <Field label="Модель"><Input name="model" aria-label="Версия модели" /></Field>
      <Field label="Период с"><Input name="from" type="datetime-local" /></Field>
      <Field label="Период по"><Input name="to" type="datetime-local" /></Field>
      <Field label="Уверенность от"><Input name="min" aria-label="Уверенность от" type="number" min={0} max={1} step="any" /></Field>
      <Field label="Уверенность до"><Input name="max" aria-label="Уверенность до" type="number" min={0} max={1} step="any" /></Field>
      <Field label="Статус"><Select name="status" aria-label="Статус"><option value="">Все</option>
        <option value="success">Успешно</option><option value="partial">Частично</option><option value="failed">Ошибка</option>
      </Select></Field>
      {[['mine', 'Моя оценка'], ...(canSeeRatings ? [['rating', 'Оценки всех пользователей']] : [])].map(([name, label]) =>
        <Field key={name} label={label}><Select name={name} aria-label={label}><option value="">Все</option>
          {ratings.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
          {name === 'mine' && <option value="unreviewed">Без моей оценки</option>}
        </Select></Field>)}
      {[['raw', 'Исходный кадр'], ['labels', 'Метки YOLO']].map(([name, label]) => <Field key={name} label={label}>
        <Select name={name} aria-label={label}><option value="">Все</option><option value="true">Есть</option><option value="false">Нет</option></Select>
      </Field>)}
      <Field label="Порядок"><Select name="sort" aria-label="Порядок"><option value="desc">Сначала новые</option><option value="asc">Сначала старые</option></Select></Field>
      <label><input type="checkbox" name="allHistory" /> Вся история</label>
      {error && <p role="alert" className="notice error">{error}</p>}
      <Button type="submit">Применить</Button><Button type="reset" variant="ghost">Сбросить</Button>
    </form>
  </details>;
}
