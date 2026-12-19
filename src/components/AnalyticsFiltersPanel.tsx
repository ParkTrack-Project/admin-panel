import { searchId } from '@/searchId';
import { useRef, useState } from 'react';
import type { Camera } from '@/api/cameras';
import type { ParkingZone } from '@/types';
import { defaultFilters, MAX_ANALYTICS_SELECTION, type AnalyticsFilters, type AnalyticsTab } from '@/router/analyticsViewState';
import { Button, Field, Input, Select } from './UiKit';
import { UiIcon } from './UiIcon';
import { closeDisclosureOnEscape } from '@/utils/focus';

const periods = [['today', 'Сегодня'], ['yesterday', 'Вчера'], ['1h', 'Последний час'],
  ['6h', 'Последние 6 часов'], ['12h', 'Последние 12 часов'], ['24h', 'Последние 24 часа'],
  ['7d', 'Последние 7 дней'], ['30d', 'Последние 30 дней'], ['custom', 'Произвольный период']] as const;
const intervals = [['off', 'Выкл.'], ['10s', '10 сек'], ['30s', '30 сек'], ['1m', '1 мин'], ['5m', '5 мин'],
  ['15m', '15 мин'], ['30m', '30 мин'], ['1h', '1 час']] as const;
const steps = [['5m', '5 минут'], ['15m', '15 минут'], ['1h', '1 час'], ['1d', '1 день']] as const;

type Props = {
  filters: AnalyticsFilters; tab: AnalyticsTab; cameras: Camera[]; zones: ParkingZone[];
  catalog: { loading: boolean; cameras: { error?: string }; zones: { error?: string } };
  onChange: (change: (previous: AnalyticsFilters) => AnalyticsFilters) => void;
  onRefresh: () => void;
};

export default function AnalyticsFiltersPanel({ filters, tab, cameras, zones, catalog, onChange, onRefresh }: Props) {
  const cameraOptions = cameras.map(camera => ({ id: String(camera.camera_id), label: (camera.title || 'Камера') + ' · #' + camera.camera_id }));
  const names = new Map(cameraOptions.map(camera => [camera.id, camera.label]));
  const zoneOptions = zones.map(zone => ({ id: String(zone.id), label: `Зона #${zone.id}`, hint: names.get(String(zone.camera_id)) || `Камера #${zone.camera_id}` }));
  const groups = [
    { key: 'selectedCameraIds' as const, title: 'Камеры', options: cameraOptions, error: catalog.cameras.error, fallback: 'Камера' },
    { key: 'selectedZoneIds' as const, title: 'Зоны', options: zoneOptions, error: catalog.zones.error, fallback: 'Зона' }
  ];
  return <div className="section-panel analytics-controls-panel analytics-filter-bar" role="region" aria-label="Фильтры аналитики">
    <div className="analytics-filter-fields">
      <Select aria-label="Временной диапазон" value={filters.period} onChange={event => {
        const period = event.target.value as AnalyticsFilters['period'];
        onChange(previous => ({ ...previous, period }));
      }}>{periods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>
      {groups.map(group => <EntityPicker key={group.key} title={group.title} options={group.options}
        selected={filters[group.key]} loading={catalog.loading} error={group.error}
        onChange={selected => onChange(previous => ({ ...previous, [group.key]: selected }))} />)}
      <details className="analytics-filter-disclosure" onKeyDown={closeDisclosureOnEscape}><summary className="button ghost">Параметры</summary>
        <div className="analytics-filter-menu">
          {tab !== 'detections' && <Field label="Детализация" htmlFor="analytics-step"><Select id="analytics-step" value={filters.granularity} onChange={event => {
            const granularity = event.target.value as AnalyticsFilters['granularity'];
            onChange(previous => ({ ...previous, granularity }));
          }}>{steps.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>}
          <Field label="Автообновление" htmlFor="analytics-refresh"><Select id="analytics-refresh" value={filters.autoRefreshInterval} onChange={event => {
            const autoRefreshInterval = event.target.value as AnalyticsFilters['autoRefreshInterval'];
            onChange(previous => ({ ...previous, autoRefreshInterval }));
          }}>{intervals.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
          {tab === 'forecast' && <Field label="Прогнозы, созданные к" htmlFor="analytics-forecast-at"><Input id="analytics-forecast-at" type="datetime-local"
            value={filters.forecastCreatedAt} onChange={event => {
              const forecastCreatedAt = event.target.value;
              onChange(previous => ({ ...previous, forecastCreatedAt }));
            }} /></Field>}
        </div>
      </details>
      <Button variant="ghost" onClick={onRefresh}>Обновить</Button>
      <Button variant="ghost" onClick={() => onChange(defaultFilters)}>Сбросить фильтры</Button>
    </div>
    {filters.period === 'custom' && <div className="analytics-filter-fields">
      {[['from', 'Начало периода'], ['to', 'Конец периода']].map(([key, label]) => <Field key={key} label={label} htmlFor={`analytics-date-${key}`}>
        <Input id={`analytics-date-${key}`} type="datetime-local" value={key === 'from' ? filters.from : filters.to} onChange={event => {
          const value = event.target.value;
          onChange(previous => ({ ...previous, [key]: value }));
        }} />
      </Field>)}
    </div>}
    <div className="analytics-filter-chips" role="group" aria-label="Активные фильтры">
      {groups.flatMap(group => filters[group.key].map(id => {
        const label = group.options.find(option => option.id === id)?.label ?? `${group.fallback} #${id}`;
        return <Button key={`${group.key}-${id}`} variant="outline" aria-label={`Убрать фильтр ${label}`} onClick={() =>
          onChange(previous => ({ ...previous, [group.key]: previous[group.key].filter(value => value !== id) }))}>{label} <UiIcon name="x" /></Button>;
      }))}
      {tab === 'forecast' && filters.forecastCreatedAt && <Button variant="outline" aria-label={`Прогнозы до ${new Date(filters.forecastCreatedAt).toLocaleString('ru-RU')} — очистить срез`}
        onClick={() => onChange(previous => ({ ...previous, forecastCreatedAt: '' }))}>
        Прогнозы до {new Date(filters.forecastCreatedAt).toLocaleString('ru-RU')} <UiIcon name="x" />
      </Button>}
    </div>
  </div>;
}

function EntityPicker({ title, options, selected, loading, error, onChange }: {
  title: string; options: Array<{ id: string; label: string; hint?: string }>; selected: string[];
  loading: boolean; error?: string; onChange: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const input = useRef<HTMLDivElement>(null);
  const query = search.trim().toLocaleLowerCase('ru');
  const id = searchId(query);
  const matching = options.filter(option => id !== undefined ? option.id === String(id) : `${option.id} ${option.label} ${option.hint ?? ''}`.toLocaleLowerCase('ru').includes(query));
  return <details className="analytics-filter-disclosure" onToggle={event => {
    const disclosure = event.currentTarget;
    if (disclosure.open) {
      for (const other of disclosure.parentElement?.querySelectorAll<HTMLDetailsElement>('details[open]') ?? []) {
        if (other !== disclosure) other.open = false;
      }
      input.current?.querySelector('input')?.focus();
    }
  }} onKeyDown={closeDisclosureOnEscape}>
    <summary className="button outline">{title}{selected.length ? ` · ${selected.length}` : ''}</summary>
    <div className="analytics-filter-menu" ref={input}>
      <Input type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label={`Поиск · ${title}`} placeholder="Название или ID" />
      {error && <span className="small" role="alert">{error}</span>}
      <div className="analytics-picker-list" role="group" aria-label={title}>
        {matching.map(option => <label key={option.id} className="analytics-check-row">
          <input type="checkbox" checked={selected.includes(option.id)} disabled={selected.length >= MAX_ANALYTICS_SELECTION && !selected.includes(option.id)}
            onChange={event => onChange(event.target.checked ? [...selected, option.id] : selected.filter(id => id !== option.id))} />
          <span>{option.label}{option.hint && <small className="small"> · {option.hint}</small>}</span>
        </label>)}
        {!matching.length && !error && <span className="small" role="status">{loading ? 'Загрузка…' : query ? 'Ничего не найдено.' : 'Нет доступных объектов.'}</span>}
      </div>
      {selected.length >= MAX_ANALYTICS_SELECTION && <span className="small" role="status">Выбрано максимум: {MAX_ANALYTICS_SELECTION}</span>}
    </div>
  </details>;
}
