import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSessionStore } from '@/auth/sessionStore';
import { readPreference, writePreference } from '@/preferences/localPreferences';
import { Button, DataState, Select } from './UiKit';
import { BulkSelectionCheckbox } from './BulkActionBar';
import '@/styles/registry.css';

export function useRegistryPreference<T extends string | number | boolean | string[]>(registry: string, field: string, initial: T) {
  const user = useSessionStore(state => state.user?.user_id);
  const partner = useSessionStore(state => state.currentPartnerId);
  const key = `registry.${registry}.${user}.${partner ?? 'all'}.${field}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const stored: unknown = JSON.parse(readPreference(key) ?? 'null');
      if (Array.isArray(initial)) return Array.isArray(stored) && stored.every(item => typeof item === 'string') ? stored as T : initial;
      return typeof stored === typeof initial ? stored as T : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => { writePreference(key, JSON.stringify(value)); }, [key, value]);
  return [value, setValue] as const;
}

export type AdminColumn<T> = { key: string; label: string; value: (row: T) => ReactNode; sort?: (row: T) => string | number };

export async function readRegistry<T>(readPage: (offset: number) => Promise<{ items: T[]; total: number }>) {
  const rows: T[] = [];
  for (;;) {
    const page = await readPage(rows.length);
    rows.push(...page.items);
    if (!page.items.length || rows.length >= page.total) return rows;
  }
}

export function AdminRegistry<T>({ registry, label, rows, columns, identify, selected, active, open, toggle, selectAll, busy, loading, empty, filterKey, more, error, unread }: {
  registry: string; label: string; rows: T[]; columns: AdminColumn<T>[]; identify: (row: T) => number;
  selected?: Set<number>; active?: number; open?: (id: number) => void;
  toggle?: (id: number, checked: boolean) => void; selectAll?: (checked: boolean) => void;
  busy?: boolean; loading?: boolean; empty: string; filterKey: string; more?: () => void; error?: string;
  unread?: (row: T) => boolean;
}) {
  const [sort, setSort] = useRegistryPreference<string>(registry, 'sort', '');
  const [hidden, setHidden] = useRegistryPreference<string[]>(registry, 'columns', []);
  const [page, setPage] = useRegistryPreference<number>(registry, 'page', 0);
  const [storedSize, setSize] = useRegistryPreference<number>(registry, 'size', 25);
  const size = [10, 25, 50, 100].includes(storedSize) ? storedSize : 25;
  const [scroll, setScroll] = useRegistryPreference<number>(registry, 'scroll', 0);
  const viewport = useRef<HTMLDivElement>(null);
  const sorting = columns.find(column => column.key === sort.replace(/^-/, ''))?.sort;
  const shown = columns.filter((column, index) => index === 0 || !hidden.includes(column.key));
  const ordered = useMemo(() => !sorting ? rows : [...rows].sort((a, b) => {
    const left = sorting(a);
    const right = sorting(b);
    const result = typeof left === 'number' && typeof right === 'number' ? left - right
      : String(left).localeCompare(String(right), 'ru', { numeric: true, sensitivity: 'base' });
    return sort.startsWith('-') ? -result : result;
  }), [rows, sorting, sort]);
  const last = Math.max(0, Math.ceil(rows.length / size) - 1);
  const current = Math.min(Math.max(0, page), last);
  const hasSelection = Boolean(selected && toggle && selectAll);
  const scrollRestored = useRef(false);
  useEffect(() => {
    if (loading || !rows.length || scrollRestored.current || !viewport.current) return;
    viewport.current.scrollTop = scroll;
    scrollRestored.current = true;
  }, [loading, rows.length, scroll]);
  useEffect(() => {
    if (more && !loading && !error && (current + 1) * size >= rows.length - 5) more();
  }, [more, loading, error, current, size, rows.length]);
  function go(next: number) {
    setPage(next);
    if (viewport.current) viewport.current.scrollTop = 0;
  }
  const previousFilter = useRef(filterKey);
  useEffect(() => {
    if (previousFilter.current === filterKey) return;
    previousFilter.current = filterKey;
    setPage(0);
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [filterKey, setPage]);
  return <section className="registry-panel admin-registry" aria-label={label}>
    <div className="registry-toolbar">
      <details><summary>Колонки</summary>
        {columns.slice(1).map(column => <label key={column.key}><input type="checkbox" checked={!hidden.includes(column.key)}
          onChange={() => setHidden(previous => previous.includes(column.key) ? previous.filter(key => key !== column.key) : [...previous, column.key])} /> {column.label}</label>)}
      </details>
    </div>
    <div className="registry-table-scroll" ref={viewport} tabIndex={0} role="region" aria-label={label}
      onScroll={event => { if (scrollRestored.current) setScroll(event.currentTarget.scrollTop); }}>
      <table className="registry-table" aria-busy={loading || busy}>
        <thead><tr>
          {hasSelection && <th scope="col"><BulkSelectionCheckbox selectedCount={rows.filter(row => selected!.has(identify(row))).length}
            totalCount={rows.length} busy={busy || loading} label={more ? 'Выбрать все загруженные результаты' : 'Выбрать все результаты'} onToggleAll={selectAll!} /></th>}
          {shown.map(column => <th key={column.key} scope="col" aria-sort={sort === column.key ? 'ascending' : sort === '-' + column.key ? 'descending' : undefined}>
            {column.sort ? <button type="button" className="registry-sort" onClick={() => { setSort(sort === column.key ? '-' + column.key : column.key); go(0); }}>
              {column.label} {sort === column.key ? '↑' : sort === '-' + column.key ? '↓' : ''}
            </button> : column.label}
          </th>)}
        </tr></thead>
        <tbody>{ordered.slice(current * size, (current + 1) * size).map(row => {
          const id = identify(row);
          return <tr key={id} data-selected={active === id || selected?.has(id) || undefined} data-unread={unread?.(row) || undefined}>
            {hasSelection && <td><input type="checkbox" aria-label={`Выбрать запись #${id}`} checked={selected!.has(id)} disabled={busy}
              onChange={event => toggle!(id, event.target.checked)} /></td>}
            {shown.map((column, index) => index === 0 ? <th key={column.key} scope="row">
              {open ? <button type="button" className="registry-sort admin-registry-open" aria-current={active === id ? 'true' : undefined}
                onClick={() => open(id)}>{column.value(row)}</button> : column.value(row)}
            </th> : <td key={column.key}>{column.value(row)}</td>)}
          </tr>;
        })}</tbody>
      </table>
      {!rows.length && !error && <DataState tone={loading ? 'loading' : 'empty'}>{loading ? 'Загрузка…' : empty}</DataState>}
    </div>
    <div className="registry-footer">
      <span>{rows.length ? current * size + 1 : 0}–{Math.min((current + 1) * size, rows.length)} из {rows.length}{more ? '+' : ''}</span>
      <Select aria-label="Строк на странице" value={size} onChange={event => { setSize(Number(event.target.value)); go(0); }}>
        {[10, 25, 50, 100].map(value => <option value={value} key={value}>{value} на странице</option>)}
      </Select>
      <div className="registry-pagination">
        <Button variant="ghost" aria-label="Предыдущая страница" disabled={current === 0} onClick={() => go(current - 1)}>‹</Button>
        <Button variant="ghost" aria-label="Следующая страница" disabled={current === last} onClick={() => go(current + 1)}>›</Button>
      </div>
    </div>
  </section>;
}
