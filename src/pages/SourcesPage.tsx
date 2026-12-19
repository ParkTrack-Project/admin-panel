import { searchId } from '@/searchId';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, type DataSource } from '@/api/client';
import { ApiRequestError } from '@/api/http';
import { useSessionStore } from '@/auth/sessionStore';
import { UiIcon } from '@/components/UiIcon';
import { Button, DataState, Input, Select, StatusPill } from '@/components/UiKit';
import { PartnerNamesContext, useShellPageInfo } from '@/layout/shellPageInfo';
import { readPreference, writePreference } from '@/preferences/localPreferences';
import { navigate, routeHref, useHashLocation } from '@/router/routes';
import { useRegistryPreference } from '@/components/AdminRegistry';
import { closeDisclosureOnEscape } from '@/utils/focus';
import '@/styles/registry.css';

const entityLabels: Record<string, string> = {
  camera: 'Камера', zone: 'Зона', weather: 'Погода', forecast: 'Прогноз',
  occupancy: 'Наблюдения занятости', routing: 'Маршрутизация', external: 'Внешний источник'
};
const descriptions = {
  active: { name: 'Активен', tone: 'success' },
  inactive: { name: 'Отключён', tone: 'neutral' },
  paused: { name: 'Приостановлен', tone: 'warning' },
  degraded: { name: 'Есть проблемы', tone: 'warning' },
  pending: { name: 'Ожидает', tone: 'info' },
  error: { name: 'Сбой', tone: 'error' },
  unknown: { name: 'Неизвестно', tone: 'neutral' }
} as const;
type SourceStatus = keyof typeof descriptions;

function sourceStatus(source: DataSource): SourceStatus {
  if (source.is_active === false) return 'inactive';
  const value = source.status || 'active';
  return Object.hasOwn(descriptions, value) ? value as SourceStatus : 'unknown';
}

function sourceStatusPill(source: DataSource) {
  const { name, tone } = descriptions[sourceStatus(source)];
  return <StatusPill tone={tone}>{name}</StatusPill>;
}

function formatDate(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ru-RU');
}

function entityLabel(entity: string) {
  return entityLabels[entity] ?? entity;
}

function sourceError(error: unknown, detail = false) {
  if (error instanceof ApiRequestError && error.status === 403) return 'Недостаточно прав для просмотра.';
  return detail ? 'Не удалось загрузить карточку источника.' : 'Не удалось загрузить реестр источников.';
}

type Filters = { query: string; type: string; status: string };
type RegistryPreferences = { filters: Filters; ascending: boolean; byId?: boolean; page: number };
const initialFilters: Filters = { query: '', type: 'all', status: 'all' };
const pageSize = 25;

function initialPreferences(key: string): RegistryPreferences {
  const defaults = { filters: initialFilters, ascending: true, page: 0 };
  try {
    const saved = readPreference(key);
    if (!saved) return defaults;
    const value = JSON.parse(saved) as Partial<RegistryPreferences>;
    const { filters, ascending, page } = value;
    if (typeof filters?.query === 'string' && typeof filters.type === 'string'
      && (filters.status === 'all' || Object.hasOwn(descriptions, filters.status))
      && typeof ascending === 'boolean' && typeof page === 'number' && Number.isSafeInteger(page) && page >= 0) {
      return { filters, ascending, page, byId: value.byId === true };
    }
  } catch {
    return defaults;
  }
  return defaults;
}

export default function SourcesPage() {
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const userId = useSessionStore(state => state.user?.user_id);
  const canViewCameras = useSessionStore(state => state.hasPermission('cameras.view'));
  const canViewZones = useSessionStore(state => state.hasPermission('zones.view'));
  const partnerNames = useContext(PartnerNamesContext);
  const hash = useHashLocation();
  const requestedId = Number(new URLSearchParams(hash.split('?')[1]).get('sourceId'));
  const [list, setList] = useState<{ items: DataSource[]; loading: boolean; loaded: boolean; error?: string }>({
    items: [], loading: true, loaded: false
  });
  const [detail, setDetail] = useState<{ id: number; source?: DataSource; error?: string }>();
  const [listRequest, refreshList] = useState(0);
  const [detailRequest, refreshDetail] = useState(0);
  const preferencesKey = 'sources.' + userId + '.' + (currentPartnerId ?? 'all');
  const [preferences, setPreferences] = useState(() => initialPreferences(preferencesKey));
  const [hidden, setHidden] = useRegistryPreference<string[]>('sources', 'columns', []);
  const { filters, ascending, page, byId } = preferences;
  const tableScroll = useRef<HTMLDivElement>(null);

  useEffect(() => {
    writePreference(preferencesKey, JSON.stringify(preferences));
  }, [preferencesKey, preferences]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setList(previous => ({ ...previous, loading: true, error: undefined }));
      const items: DataSource[] = [];
      try {
        while (true) {
          const result = await api.sources.list({
            partner_id: currentPartnerId, top: 100, offset: items.length
          }, controller.signal);
          items.push(...result.items);
          if (!result.items.length || items.length >= result.total) break;
        }
        if (!controller.signal.aborted) setList({ items, loading: false, loaded: true });
      } catch (error) {
        if (!controller.signal.aborted) {
          setList(previous => ({ ...previous, loading: false, error: sourceError(error) }));
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [currentPartnerId, listRequest]);

  const sourceTypes = useMemo(() => [...new Set(list.items.map(source => source.entity_type))].sort(), [list.items]);
  const filtered = useMemo(() => {
    const query = filters.query.trim().toLocaleLowerCase('ru');
    const id = searchId(query);
    return list.items.filter(source => {
      const match = id !== undefined ? source.source_id === id : !query || [
        source.title, source.source_type, entityLabel(source.entity_type), source.entity_type,
        descriptions[sourceStatus(source)].name, partnerNames.get(source.partner_id ?? -1), String(source.source_id)
      ].some(value => value?.toLocaleLowerCase('ru').includes(query));
      return match && (filters.type === 'all' || source.entity_type === filters.type)
        && (filters.status === 'all' || sourceStatus(source) === filters.status);
    }).sort((a, b) => (ascending ? 1 : -1) * (byId ? a.source_id - b.source_id : a.title.localeCompare(b.title, 'ru', { numeric: true })));
  }, [list.items, filters, ascending, byId, partnerNames]);
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const boundedPage = Math.min(page, lastPage);
  const items = filtered.slice(boundedPage * pageSize, (boundedPage + 1) * pageSize);
  const explicitSource = list.items.find(source => source.source_id === requestedId);
  const selected = explicitSource ?? items[0];
  const selectedId = selected?.source_id;
  const currentDetail = detail?.id === selectedId ? detail : undefined;
  const source = currentDetail?.source ?? selected;
  const issues = list.items.filter(item => ['degraded', 'error'].includes(sourceStatus(item))).length;

  useShellPageInfo({ detail: explicitSource?.title, count: list.loaded ? list.items.length : undefined });

  useEffect(() => {
    if (!list.loaded || !tableScroll.current) return;
    tableScroll.current.scrollTop = Number(readPreference(preferencesKey + '.scroll')) || 0;
  }, [list.loaded, preferencesKey]);

  useEffect(() => {
    if (selectedId === undefined) return;
    const controller = new AbortController();
    api.sources.get(selectedId, controller.signal).then(result => {
      if (!controller.signal.aborted) setDetail({ id: selectedId, source: result });
    }).catch(error => {
      if (!controller.signal.aborted) setDetail({ id: selectedId, error: sourceError(error, true) });
    });
    return () => controller.abort();
  }, [selectedId, detailRequest, listRequest]);

  function updateFilters(field: keyof Filters, value: string) {
    setPreferences(previous => ({ ...previous, filters: { ...previous.filters, [field]: value }, page: 0 }));
    resetScroll();
    if (requestedId) navigate('sources');
  }

  function resetScroll() {
    if (tableScroll.current) tableScroll.current.scrollTop = 0;
    writePreference(preferencesKey + '.scroll', '0');
  }

  function goToPage(index: number) {
    setPreferences(previous => ({ ...previous, page: index }));
    resetScroll();
    if (requestedId) navigate('sources');
  }

  function linkedObject(source: DataSource) {
    const id = String(source.entity_id);
    const href = source.entity_type === 'camera' && canViewCameras ? routeHref('cameras', { cameraId: id })
      : source.entity_type === 'zone' && canViewZones ? routeHref('zones', { zoneId: id }) : undefined;
    const label = entityLabel(source.entity_type) + ' #' + id;
    return href ? <a href={href}>{label}</a> : label;
  }

  return (
    <section className="page-stack sources-page">
      <div className="page-heading">
        <div>
          <h1>Источники данных</h1>
          {list.loaded && <p>{list.items.length} в реестре{issues > 0 && ' · ' + issues + ' требуют внимания'}</p>}
        </div>
        <Button type="button" variant="outline" onClick={() => refreshList(value => value + 1)} disabled={list.loading}>
          {list.loading && list.loaded ? 'Обновление…' : 'Обновить'}
        </Button>
      </div>

      <div className="registry-toolbar">
        <label className="registry-search">
          <UiIcon name="search" />
          <Input type="search" aria-label="Найти источник" placeholder="Название или ID источника"
            value={filters.query} onChange={event => updateFilters('query', event.target.value)} />
        </label>
        <Select aria-label="Тип источника" value={filters.type} onChange={event => updateFilters('type', event.target.value)}>
          <option value="all">Все типы</option>
          {sourceTypes.map(type => <option value={type} key={type}>{entityLabel(type)}</option>)}
        </Select>
        <Select aria-label="Состояние источника" value={filters.status} onChange={event => updateFilters('status', event.target.value)}>
          <option value="all">Все состояния</option>
          {Object.entries(descriptions).map(([key, { name }]) => <option key={key} value={key}>{name}</option>)}
        </Select>
        {(filters.query || filters.status !== 'all' || filters.type !== 'all') && (
          <Button type="button" variant="ghost" onClick={() => {
            setPreferences(previous => ({ ...previous, filters: initialFilters }));
            goToPage(0);
          }}>Сбросить</Button>
        )}
      </div>

      {list.error && <DataState tone="error">{list.error}</DataState>}
      {list.loading && !list.loaded && <DataState tone="loading">Загрузка источников…</DataState>}
      {list.loaded && (
        <div className="registry-detail-grid">
          {items.length > 0 ? (
            <div className="registry-panel">
              <details className="source-registry-columns" onKeyDown={closeDisclosureOnEscape}><summary>Колонки</summary>
                {['Тип', 'Состояние', 'Объект', 'Организация'].map(label => <label key={label}>
                  <input type="checkbox" checked={!hidden.includes(label)} onChange={() => setHidden(previous =>
                    previous.includes(label) ? previous.filter(item => item !== label) : [...previous, label])} /> {label}
                </label>)}
              </details>
              <div ref={tableScroll} className="registry-table-scroll" tabIndex={0} role="region" aria-label="Реестр источников"
                onScroll={event => writePreference(preferencesKey + '.scroll', String(event.currentTarget.scrollTop))}>
                <table className="registry-table">
                  <thead>
                    <tr>
                      <th scope="col" aria-sort={byId ? undefined : ascending ? 'ascending' : 'descending'}>
                        <button type="button" className="registry-sort" onClick={() => {
                          setPreferences(previous => ({ ...previous, byId: false, ascending: previous.byId || !previous.ascending }));
                          goToPage(0);
                        }}>
                          Источник {!byId && <UiIcon name={ascending ? 'chevron-up' : 'chevron-down'} />}
                        </button>
                      </th>
                      <th scope="col" aria-sort={!byId ? undefined : ascending ? 'ascending' : 'descending'}>
                        <button type="button" className="registry-sort" onClick={() => {
                          setPreferences(previous => ({ ...previous, byId: true, ascending: !previous.byId || !previous.ascending }));
                          goToPage(0);
                        }}>ID {byId && <UiIcon name={ascending ? 'chevron-up' : 'chevron-down'} />}</button>
                      </th>
                      {['Тип', 'Состояние', 'Объект', 'Организация'].filter(label => !hidden.includes(label))
                        .map(label => <th key={label} scope="col">{label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(item => (
                      <tr key={item.source_id} data-selected={selectedId === item.source_id || undefined}>
                        <th scope="row">
                          <a href={'#/sources?sourceId=' + item.source_id} aria-current={selectedId === item.source_id ? 'true' : undefined}>
                            {item.title}
                          </a>
                        </th>
                        <td>#{item.source_id}</td>
                        {!hidden.includes('Тип') && <td>{item.source_type}</td>}
                        {!hidden.includes('Состояние') && <td>{sourceStatusPill(item)}</td>}
                        {!hidden.includes('Объект') && <td>{linkedObject(item)}</td>}
                        {!hidden.includes('Организация') && <td>{item.partner_id === null ? '—' : partnerNames.get(item.partner_id) ?? '#' + item.partner_id}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="registry-footer">
                <span>{boundedPage * pageSize + 1}–{Math.min((boundedPage + 1) * pageSize, filtered.length)} из {filtered.length}</span>
                {lastPage > 0 && (
                  <div className="registry-pagination">
                    <Button type="button" variant="outline" aria-label="Предыдущая страница"
                      onClick={() => goToPage(boundedPage - 1)} disabled={boundedPage === 0}>‹</Button>
                    <Button type="button" variant="outline" aria-label="Следующая страница"
                      onClick={() => goToPage(boundedPage + 1)} disabled={boundedPage === lastPage}>›</Button>
                  </div>
                )}
              </div>
            </div>
          ) : <DataState tone="empty">{list.items.length ? 'По вашим фильтрам источники не найдены.' : 'В этом контексте пока нет источников.'}</DataState>}

          {source && (
            <aside className="registry-panel registry-detail" aria-label="Карточка источника">
              <div>
                <h2>{source.title}</h2>
                <p>{entityLabel(source.entity_type)} · {source.source_type}</p>
              </div>
              <div className="registry-detail-status">{sourceStatusPill(source)}</div>
              {!currentDetail && <div className="small" role="status">Загрузка сведений…</div>}
              {currentDetail?.error && <>
                <DataState tone="error">{currentDetail.error}</DataState>
                <Button type="button" variant="outline" onClick={() => {
                  setDetail(undefined);
                  refreshDetail(value => value + 1);
                }}>Повторить</Button>
              </>}
              <dl className="registry-properties">
                <dt>Организация</dt>
                <dd>{source.partner_id === null ? '—' : partnerNames.get(source.partner_id) ?? '#' + source.partner_id}</dd>
                <dt>Обновлена запись об источнике</dt><dd>{formatDate(source.updated_at)}</dd>
                <dt>Последнее успешное поступление данных</dt><dd>{formatDate(source.last_data_at ?? undefined)}</dd>
                <dt>Последний сбой</dt><dd>{source.last_error || '—'}</dd>
              </dl>
              <section className="registry-linked">
                <h3>Связанный объект</h3>
                <p>{linkedObject(source)}</p>
              </section>
              <details className="registry-advanced">
                <summary>Расширенные параметры</summary>
                <dl className="registry-properties">
                  <dt>ID источника</dt><dd>{source.source_id}</dd>
                  <dt>Создан</dt><dd>{formatDate(source.created_at)}</dd>
                  <dt>Признак активности</dt><dd>{source.is_active ? 'Да' : 'Нет'}</dd>
                </dl>
              </details>
            </aside>
          )}
        </div>
      )}
    </section>
  );
}
