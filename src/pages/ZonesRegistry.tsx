import { searchId } from '@/searchId';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { camerasApi, type Camera } from '@/api/cameras';
import { listAllZones, zonesApi } from '@/api/zones';
import { useSessionStore } from '@/auth/sessionStore';
import { BulkSelectionCheckbox } from '@/components/BulkActionBar';
import { Button, Input, Select, StatusPill } from '@/components/UiKit';
import { UiIcon } from '@/components/UiIcon';
import { closeDisclosureOnEscape } from '@/utils/focus';
import { freshnessLimit } from '@/dashboard/overview';
import { zoneGeometry } from '@/geometry/zoneGeometry';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useShellPageInfo } from '@/layout/shellPageInfo';
import { routeHref } from '@/router/routes';
import { ZONE_LOCATION_TYPES, ZONE_LOCATION_TYPE_LABELS, type ParkingZone } from '@/types';

const filtersConfig = {
  status: { title: 'Состояние', options: { active: 'Активные', inactive: 'Отключённые' } },
  geometry: { title: 'Геометрия', options: { complete: 'Кадр и карта', frame: 'Только кадр', map: 'Только карта', empty: 'Без геометрии' } },
  freshness: { title: 'Свежесть', options: { fresh: 'Свежие данные', stale: 'Устаревшие данные', missing: 'Без данных' } },
  location: { title: 'Расположение', options: Object.fromEntries(ZONE_LOCATION_TYPES.map(type => [type, ZONE_LOCATION_TYPE_LABELS[type].split(' - ')[1]])) },
  payment: { title: 'Оплата', options: { free: 'Бесплатные', paid: 'Платные' } },
  access: { title: 'Доступ', options: { public: 'Публичные', private: 'Частные' } },
  accessibility: { title: 'Доступность', options: { accessible: 'Для инвалидов', regular: 'Обычные' } }
};
type Filters = Partial<Record<keyof typeof filtersConfig, string>>;
const filterKeys = Object.keys(filtersConfig) as (keyof Filters)[];

const columns = [
  { key: 'camera', label: 'Камера' },
  { key: 'occupancy', label: 'Занятость' },
  { key: 'geometry', label: 'Геометрия' },
  { key: 'freshness', label: 'Данные' },
  { key: 'status', label: 'Состояние' }
] as const;
type Column = typeof columns[number]['key'];
type RegistryView = {
  search: string; filters: Filters; sort: string; hidden: Column[]; page: number; pageSize: number;
  scrollTop: number; scrollLeft: number;
};
const registryViews = new Map<string, RegistryView>();

const GEOMETRY_LABELS = { complete: 'Кадр и карта', frame: 'Только кадр', map: 'Только карта', empty: '—' };
const pageSizes = [10, 25, 50, 100, 200];
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const timeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

function zoneFacts(zone: ParkingZone, now: number) {
  const { frame: hasFrame, map: hasMap } = zoneGeometry(zone);
  const observedAt = Date.parse(zone.occupancy_updated_at ?? '');
  return {
    status: zone.is_active === false ? 'inactive' : 'active',
    geometry: hasFrame && hasMap ? 'complete' : hasFrame ? 'frame' : hasMap ? 'map' : 'empty',
    freshness: !Number.isFinite(observedAt) || observedAt > now ? 'missing' : now - observedAt > freshnessLimit(import.meta.env.VITE_ANALYTICS_STALE_MINUTES) ? 'stale' : 'fresh',
    location: zone.location_type ?? '',
    payment: zone.pay > 0 ? 'paid' : 'free',
    access: zone.is_private ? 'private' : 'public',
    accessibility: zone.is_accessible ? 'accessible' : 'regular',
    observedAt
  } as const;
}

function searchRank(zone: ParkingZone, cameraName: string, query: string) {
  if (!query) return 0;
  const id = String(searchId(query) ?? query);
  if (String(zone.id) === id) return 0;
  if (String(zone.camera_id) === id) return 1;
  if (cameraName.toLocaleLowerCase('ru-RU').includes(query)) return 2;
  if (String(zone.id).includes(id) || String(zone.camera_id).includes(id)
    || `зона #${zone.id}`.includes(query)) return 3;
  return -1;
}

export default function ZonesRegistry({ query }: { query: URLSearchParams }) {
  const partnerId = useSessionStore(state => state.currentPartnerId);
  const userId = useSessionStore(state => state.user?.user_id);
  const canViewCameras = useSessionStore(state => state.hasPermission('cameras.view'));
  const registryHref = window.location.hash;
  const registryKey = JSON.stringify([userId, partnerId, registryHref]);
  const savedView = registryViews.get(registryKey);
  const canCreate = useSessionStore(state => state.hasPermission('zones.create'));
  const canEdit = useSessionStore(state => state.hasPermission('zones.update'));
  const canDelete = useSessionStore(state => state.hasPermission('zones.delete'));
  const { confirm, success } = useFeedbackStore.getState();
  const [zones, setZones] = useState<ParkingZone[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [cameraError, setCameraError] = useState(false);
  const [search, setSearch] = useState(savedView?.search ?? '');
  const [filters, setFilters] = useState<Filters>(() => savedView?.filters ?? ({
    status: query.get('status') === 'inactive' ? 'inactive' : undefined,
    freshness: query.get('attention') === 'fresh' ? 'fresh' : undefined
  }));
  const extraFilterCount = filterKeys.slice(3).filter(key => filters[key]).length;
  const [sort, setSort] = useState(savedView?.sort ?? 'relevance');
  const [hidden, setHidden] = useState<Column[]>(savedView?.hidden ?? []);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(savedView?.page ?? 1);
  const [pageSize, setPageSize] = useState(savedView?.pageSize ?? 25);
  const [refresh, setRefresh] = useState(0);
  const columnMenu = useRef<HTMLDetailsElement>(null);
  const tableScroll = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const previous = registryViews.get(registryKey);
    registryViews.set(registryKey, { search, filters, sort, hidden, page, pageSize,
      scrollTop: previous?.scrollTop ?? 0, scrollLeft: previous?.scrollLeft ?? 0 });
  }, [registryKey, search, filters, sort, hidden, page, pageSize]);

  useLayoutEffect(() => {
    if (loading) return;
    const main = document.getElementById('admin-main');
    const table = tableScroll.current;
    const view = registryViews.get(registryKey);
    if (!main || !table || !view) return;
    main.scrollTop = view.scrollTop;
    table.scrollLeft = view.scrollLeft;
    function recordScroll() {
      const current = registryViews.get(registryKey);
      if (main && table && current) {
        current.scrollTop = main.scrollTop;
        current.scrollLeft = table.scrollLeft;
      }
    }
    main.addEventListener('scroll', recordScroll);
    table.addEventListener('scroll', recordScroll);
    return () => {
      main.removeEventListener('scroll', recordScroll);
      table.removeEventListener('scroll', recordScroll);
    };
  }, [registryKey, loading]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    setCameraError(false);
    listAllZones({ partner_id: partnerId }, controller.signal).then(data => {
      if (!controller.signal.aborted) setZones(data);
    }).catch(err => {
      if (!controller.signal.aborted) setError(String(err?.message || err));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    if (canViewCameras) camerasApi.list({ partner_id: partnerId }, controller.signal).then(data => {
      if (!controller.signal.aborted) setCameras(data);
    }).catch(() => {
      if (!controller.signal.aborted) setCameraError(true);
    });
    return () => controller.abort();
  }, [partnerId, refresh, canViewCameras]);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !columnMenu.current?.contains(event.target) && columnMenu.current) {
        columnMenu.current.open = false;
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const rows = useMemo(() => {
    const names = new Map(cameras.map(camera => [camera.camera_id, camera.title ?? '']));
    const term = search.trim().toLocaleLowerCase('ru-RU');
    const now = Date.now();
    return zones.map(zone => {
      const cameraName = names.get(zone.camera_id) || '';
      return { zone, cameraName, rank: searchRank(zone, cameraName, term), ...zoneFacts(zone, now) };
    }).filter(row => row.rank >= 0 && filterKeys.every(key => !filters[key] || filters[key] === row[key]))
      .sort((left, right) => {
        const byId = collator.compare(String(left.zone.id), String(right.zone.id));
        if (sort === 'zone-desc') return -byId;
        if (sort === 'camera') return collator.compare(left.cameraName, right.cameraName) || byId;
        return (sort === 'relevance' ? left.rank - right.rank : 0) || byId;
      });
  }, [cameras, zones, search, filters, sort]);

  const allIds = rows.map(row => String(row.zone.id));
  const selectedIds = allIds.filter(id => selected.has(id));
  const hasSelection = selectedIds.length > 0;
  const visibleColumns = columns.filter(column => !hidden.includes(column.key));
  const colSpan = visibleColumns.length + 3;
  const lastPage = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, lastPage);
  const pageRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useShellPageInfo({ count: rows.length });

  function resetPageAndSelection() {
    setPage(1);
    setSelected(new Set());
  }

  function toggleZone(id: string) {
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function updateSelection(action: 'activate' | 'deactivate' | 'delete') {
    if (!hasSelection || busy || (action === 'delete' ? !canDelete : !canEdit)) return;
    if (action === 'delete' && !await confirm({
      title: 'Удалить выбранные зоны?',
      message: `Будет удалено зон: ${selectedIds.length}. Это действие нельзя отменить.`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    })) return;

    setBusy(true);
    setError(undefined);
    const results = await Promise.allSettled(selectedIds.map(async id => {
      if (action === 'delete') {
        await zonesApi.delete(id);
        return { id, updated: undefined };
      }
      return { id, updated: await zonesApi.update(id, { is_active: action === 'activate' }) };
    }));
    const completed = new Map(results.flatMap(result => result.status === 'fulfilled' ? [[result.value.id, result.value.updated] as const] : []));
    setZones(previous => previous.flatMap(zone => {
      const id = String(zone.id);
      if (!completed.has(id)) return [zone];
      const updated = completed.get(id);
      return updated ? [updated] : [];
    }));
    setSelected(previous => new Set([...previous].filter(id => !completed.has(id))));
    if (completed.size) success(action === 'delete' ? `Удалено зон: ${completed.size}` : `Обновлено зон: ${completed.size}`);
    const failures = results.flatMap((result, index) =>
      result.status === 'rejected' ? [`#${selectedIds[index]}: ${String(result.reason?.message || result.reason)}`] : []);
    if (failures.length) setError(`Не удалось обработать зоны. ${failures.join(' · ')}`);
    setBusy(false);
  }

  return (
    <section className="page-stack zones-registry">
      <div className="page-heading">
        <div><h1>Парковочные зоны</h1><p>{rows.length} зон · {rows.filter(row => row.status === 'active').length} активных</p></div>
        {canCreate && <a className="button primary" href={routeHref('zones', { create: '1' })}><UiIcon name="plus" />Создать зону</a>}
      </div>
      <div className="registry-toolbar zone-toolbar">
        <label className="registry-search">
          <UiIcon name="search" />
          <Input type="search" aria-label="Найти зону или камеру" placeholder="Зона или камера по ID, названию" value={search}
            onChange={event => { setSearch(event.target.value); resetPageAndSelection(); }} />
        </label>
        <div className="zone-filters" role="group" aria-label="Фильтры зон">
          {filterKeys.slice(0, 3).map(key => {
            const { title, options } = filtersConfig[key];
            return <Select key={key} value={filters[key] ?? ''} aria-label={title}
              onChange={event => { setFilters({ ...filters, [key]: event.target.value }); resetPageAndSelection(); }}>
              <option value="">{title}</option>
              {Object.entries(options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>;
          })}
          <details className="zone-columns zone-extra-filters" onKeyDown={closeDisclosureOnEscape}>
            <summary className="button outline">Ещё фильтры{extraFilterCount ? ` · ${extraFilterCount}` : ''}<UiIcon name="chevron-down" /></summary>
            <div className="zone-column-menu zone-extra-menu">
              {filterKeys.slice(3).map(key => {
                const { title, options } = filtersConfig[key];
                return <label key={key}><span className="small">{title}</span>
                  <Select value={filters[key] ?? ''} aria-label={title}
                    onChange={event => { setFilters({ ...filters, [key]: event.target.value }); resetPageAndSelection(); }}>
                    <option value="">Все</option>
                    {Object.entries(options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select></label>;
              })}
            </div>
          </details>
          {Object.values(filters).some(Boolean) && <Button type="button" variant="ghost" aria-label="Сбросить фильтры" title="Сбросить фильтры"
            onClick={() => { setFilters({}); resetPageAndSelection(); }}><UiIcon name="x" /></Button>}
        </div>
        <div className="zone-table-options">
          <details ref={columnMenu} className="zone-columns" onKeyDown={closeDisclosureOnEscape}>
            <summary className="button ghost"><UiIcon name="columns" />Колонки</summary>
            <div className="zone-column-menu">
              {columns.map(({ key, label }) => <label key={key}><input type="checkbox" checked={!hidden.includes(key)}
                onChange={() => setHidden(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key])} />{label}</label>)}
            </div>
          </details>
          <Select aria-label="Сортировка" value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>
            <option value="relevance">По релевантности</option>
            <option value="zone-asc">По ID зоны ↑</option>
            <option value="zone-desc">По ID зоны ↓</option>
            <option value="camera">По названию камеры</option>
          </Select>
        </div>
      </div>
      {cameraError && <div className="notice warning">Названия камер недоступны. Поиск по ID работает.</div>}
      {error && <div className="notice error" role="alert">{error} <Button variant="ghost" disabled={loading || busy}
        onClick={() => setRefresh(value => value + 1)}>Обновить</Button></div>}
      <div className="registry-panel">
        <div className="registry-table-scroll" ref={tableScroll}>
          <table className="registry-table zone-table" aria-label="Парковочные зоны" aria-busy={loading || busy}>
            <thead>
              <tr className={hasSelection ? 'zone-selection-header' : undefined}>
                <th scope="col" className="zone-check">
                  <BulkSelectionCheckbox selectedCount={selectedIds.length} totalCount={allIds.length} busy={busy || loading}
                    label="Выбрать все отфильтрованные зоны" onToggleAll={checked => setSelected(checked ? new Set(allIds) : new Set())} />
                </th>
                {hasSelection ? <th colSpan={colSpan - 1}>
                  <div className="zone-bulk-actions" role="group" aria-label={`Действия для выбранных зон (${selectedIds.length})`}>
                    <Button variant="ghost" disabled={busy || !canEdit} onClick={() => void updateSelection('activate')}><UiIcon name="circle-check" />Активировать</Button>
                    <Button variant="ghost" disabled={busy || !canEdit} onClick={() => void updateSelection('deactivate')}><UiIcon name="circle-minus" />Деактивировать</Button>
                    <Button variant="ghost" disabled={busy || !canDelete} onClick={() => void updateSelection('delete')}><UiIcon name="trash" />Удалить</Button>
                  </div>
                </th> : <>
                  <th scope="col">Парковочная зона</th>
                  {visibleColumns.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}
                  <th scope="col" className="zone-open-column"><span className="zone-visually-hidden">Открыть зону</span></th>
                </>}
              </tr>
            </thead>
            <tbody>
              {pageRows.map(row => {
                const id = String(row.zone.id);
                const href = routeHref('zones', { zoneId: id, ...(registryHref !== routeHref('zones') && { from: registryHref }) });
                const cameraLabel = row.cameraName ? `${row.cameraName} · #${row.zone.camera_id}` : `#${row.zone.camera_id}`;
                const cells = {
                  camera: canViewCameras ? <a href={routeHref('cameras', { cameraId: String(row.zone.camera_id) })}
                    onClick={event => event.stopPropagation()}>{cameraLabel}</a> : cameraLabel,
                  occupancy: `${row.zone.occupied ?? '—'} из ${row.zone.capacity}`,
                  geometry: GEOMETRY_LABELS[row.geometry],
                  freshness: Number.isFinite(row.observedAt) ? <time dateTime={new Date(row.observedAt).toISOString()}
                    title={new Date(row.observedAt).toLocaleString('ru-RU')}>{timeFormat.format(row.observedAt)}</time> : '—',
                  status: row.status === 'inactive' ? <StatusPill>Отключена</StatusPill>
                    : row.geometry !== 'complete' ? <StatusPill tone="warning">Нужно разметить</StatusPill>
                    : row.freshness === 'stale' ? <StatusPill tone="warning">Устарела</StatusPill>
                    : <StatusPill tone="success">Активна</StatusPill>
                };
                return <tr key={id} data-selected={selected.has(id)} onClick={() => {
                  if (hasSelection) {
                    if (!busy) toggleZone(id);
                  } else window.location.hash = href;
                }}>
                  <td className="zone-check" onClick={event => event.stopPropagation()}>
                    <input type="checkbox" checked={selected.has(id)} disabled={busy} aria-label={`Выбрать зону #${id}`}
                      onChange={() => toggleZone(id)} />
                  </td>
                  <th scope="row">Зона #{id}</th>
                  {visibleColumns.map(({ key }) => <td key={key}>{cells[key]}</td>)}
                  <td className="zone-open-column"><a className="button ghost zone-open" href={href}
                    aria-label={`Открыть зону #${id}${hasSelection ? ' в новой вкладке' : ''}`}
                    title={hasSelection ? 'Открыть в новой вкладке' : 'Открыть'}
                    target={hasSelection ? '_blank' : undefined} rel={hasSelection ? 'noopener' : undefined}
                    onClick={event => event.stopPropagation()}><UiIcon name="arrow-right" /></a></td>
                </tr>;
              })}
              {!pageRows.length && <tr><td colSpan={colSpan}><div className="empty-state" role="status">
                {loading ? 'Загрузка зон…' : error ? 'Список зон недоступен.' : zones.length ? 'По заданным условиям зоны не найдены.' : 'Зон пока нет.'}
              </div></td></tr>}
            </tbody>
          </table>
        </div>
        <ZonePagination page={currentPage} pageSize={pageSize} lastPage={lastPage}
          count={rows.length} onPage={setPage} onSize={size => { setPageSize(size); setPage(1); }} />
      </div>
    </section>
  );
}

function ZonePagination({ page, pageSize, lastPage, count, onPage, onSize }: {
  page: number; pageSize: number; lastPage: number; count: number;
  onPage: (page: number) => void; onSize: (size: number) => void;
}) {
  const [jump, setJump] = useState('');
  const pages = lastPage <= 7 ? Array.from({ length: lastPage }, (_, index) => index + 1)
    : [...new Set([1, Math.max(2, Math.min(page - 1, lastPage - 3)), Math.max(3, Math.min(page, lastPage - 2)),
      Math.max(4, Math.min(page + 1, lastPage - 1)), lastPage])];
  return <nav className="registry-footer zone-pagination" aria-label="Страницы зон">
    <span role="status">{count ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, count)} из {count}</span>
    <label>Строк на странице <Select value={pageSize} onChange={event => onSize(Number(event.target.value))}>
      {pageSizes.map(size => <option key={size} value={size}>{size}</option>)}
    </Select></label>
    <div className="registry-pagination">
      <Button variant="ghost" aria-label="Предыдущая страница" disabled={page === 1} onClick={() => onPage(page - 1)}><UiIcon name="chevron-left" /></Button>
      {pages.map((number, index) => <span key={number} className="zone-page-number">
        {index > 0 && pages[index - 1] + 1 < number && <span aria-hidden="true">…</span>}
        <Button variant={number === page ? 'outline' : 'ghost'} aria-current={number === page ? 'page' : undefined}
          aria-label={`Страница ${number}`} onClick={() => onPage(number)}>{number}</Button>
      </span>)}
      <Button variant="ghost" aria-label="Следующая страница" disabled={page === lastPage} onClick={() => onPage(page + 1)}><UiIcon name="chevron-right" /></Button>
    </div>
    <form onSubmit={event => {
      event.preventDefault();
      if (jump.trim() && Number.isSafeInteger(Number(jump))) onPage(Math.min(lastPage, Math.max(1, Number(jump))));
      setJump('');
    }}>
      <label>К странице <Input type="text" inputMode="numeric" pattern="[0-9]+" placeholder={String(page)} value={jump}
        disabled={lastPage === 1} onChange={event => setJump(event.target.value)} /></label>
    </form>
  </nav>;
}
