import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSessionStore } from '@/auth/sessionStore';
import { readPreference, writePreference } from '@/preferences/localPreferences';
import { Button, DataState, Select } from './UiKit';
import { BulkSelectionCheckbox } from './BulkActionBar';
import { UiIcon } from './UiIcon';
import { closeDisclosureOnEscape } from '@/utils/focus';
import '@/styles/registry.css';

function useRegistryPreferenceKey(registry: string, field: string) {
  const user = useSessionStore(state => state.user?.user_id);
  const partner = useSessionStore(state => state.currentPartnerId);
  return `registry.${registry}.${user}.${partner ?? 'all'}.${field}`;
}

export function useRegistryPreference<T extends string | number | boolean | string[]>(registry: string, field: string, initial: T) {
  const key = useRegistryPreferenceKey(registry, field);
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

/** Scroll offsets are not render state. Persist once after scrolling stops. */
export function useRegistryScrollPosition(registry: string) {
  const key = useRegistryPreferenceKey(registry, 'scroll');
  const [initialOffset] = useState(() => {
    const value = Number(readPreference(key));
    return Number.isFinite(value) && value >= 0 ? value : 0;
  });
  const latest = useRef(initialOffset);
  const pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (pending.current) {
      writePreference(key, JSON.stringify(latest.current));
      pending.current = false;
    }
  }, [key]);
  const saveOffset = useCallback((offset: number) => {
    if (latest.current === offset) return;
    latest.current = offset;
    pending.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 160);
  }, [flush]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [flush]);
  return { initialOffset, saveOffset };
}

export type AdminColumn<T> = { key: string; label: string; value: (row: T) => ReactNode; sort?: (row: T) => string | number };
type RegistrySelection = {
  ids: ReadonlySet<number>;
  onToggle: (id: number, checked: boolean) => void;
  onSelectAll: (checked: boolean) => void;
};

export async function readRegistry<T>(readPage: (offset: number) => Promise<{ items: T[]; total: number }>) {
  const rows: T[] = [];
  for (;;) {
    const page = await readPage(rows.length);
    rows.push(...page.items);
    if (!page.items.length || rows.length >= page.total) return rows;
  }
}

export function AdminRegistry<T>({ registry, label, rows, columns, identify, selection, active, open, busy, loading, empty, filterKey, more, error, unread }: {
  registry: string; label: string; rows: T[]; columns: AdminColumn<T>[]; identify: (row: T) => number;
  selection?: RegistrySelection; active?: number; open?: (id: number) => void;
  busy?: boolean; loading?: boolean; empty: string; filterKey: string; more?: () => void; error?: string;
  unread?: (row: T) => boolean;
}) {
  const [sort, setSort] = useRegistryPreference<string>(registry, 'sort', '');
  const [hidden, setHidden] = useRegistryPreference<string[]>(registry, 'columns', []);
  const [page, setPage] = useRegistryPreference<number>(registry, 'page', 0);
  const [storedSize, setSize] = useRegistryPreference<number>(registry, 'size', 25);
  const size = [10, 25, 50, 100].includes(storedSize) ? storedSize : 25;
  const { initialOffset, saveOffset } = useRegistryScrollPosition(registry);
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
  const scrollRestored = useRef(false);
  useEffect(() => {
    if (loading || !rows.length || scrollRestored.current || !viewport.current) return;
    viewport.current.scrollTop = initialOffset;
    scrollRestored.current = true;
  }, [loading, rows.length, initialOffset]);
  useEffect(() => {
    if (more && !loading && !error && (current + 1) * size >= rows.length - 5) more();
  }, [more, loading, error, current, size, rows.length]);
  function go(next: number) {
    setPage(next);
    if (viewport.current) viewport.current.scrollTop = 0;
    saveOffset(0);
  }
  const previousFilter = useRef(filterKey);
  useEffect(() => {
    if (previousFilter.current === filterKey) return;
    previousFilter.current = filterKey;
    setPage(0);
    if (viewport.current) viewport.current.scrollTop = 0;
    saveOffset(0);
  }, [filterKey, setPage, saveOffset]);
  return <section className="registry-panel admin-registry" aria-label={label}>
    <div className="registry-toolbar admin-registry-tools">
      <span className="small">{loading ? 'Загрузка…' : `Записей: ${rows.length}${more ? '+' : ''}`}</span>
      <details className="registry-columns" onKeyDown={closeDisclosureOnEscape}><summary className="button outline"><UiIcon name="columns" /> Колонки</summary>
        <div className="registry-column-options">
          {columns.slice(1).map(column => <label key={column.key}><input type="checkbox" checked={!hidden.includes(column.key)}
            onChange={() => setHidden(previous => previous.includes(column.key) ? previous.filter(key => key !== column.key) : [...previous, column.key])} /> {column.label}</label>)}
        </div>
      </details>
    </div>
    <div className="registry-table-scroll" ref={viewport} tabIndex={0} role="region" aria-label={label}
      onScroll={event => { if (scrollRestored.current) saveOffset(event.currentTarget.scrollTop); }}>
      <table className="registry-table" aria-busy={loading || busy}>
        <thead><tr>
          {selection && <th scope="col"><BulkSelectionCheckbox selectedCount={rows.filter(row => selection.ids.has(identify(row))).length}
            totalCount={rows.length} busy={busy || loading} label={more ? 'Выбрать все загруженные результаты' : 'Выбрать все результаты'} onToggleAll={selection.onSelectAll} /></th>}
          {shown.map(column => <th key={column.key} scope="col" aria-sort={sort === column.key ? 'ascending' : sort === '-' + column.key ? 'descending' : undefined}>
            {column.sort ? <button type="button" className="registry-sort" onClick={() => { setSort(sort === column.key ? '-' + column.key : column.key); go(0); }}>
              {column.label} {sort === column.key ? <UiIcon name="chevron-up" /> : sort === '-' + column.key ? <UiIcon name="chevron-down" /> : null}
            </button> : column.label}
          </th>)}
        </tr></thead>
        <tbody>{ordered.slice(current * size, (current + 1) * size).map(row => {
          const id = identify(row);
          return <tr key={id} data-selected={active === id || selection?.ids.has(id) || undefined} data-unread={unread?.(row) || undefined}>
            {selection && <td><input type="checkbox" aria-label={`Выбрать запись #${id}`} checked={selection.ids.has(id)} disabled={busy}
              onChange={event => selection.onToggle(id, event.target.checked)} /></td>}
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
        <Button variant="ghost" aria-label="Предыдущая страница" disabled={current === 0} onClick={() => go(current - 1)}><UiIcon name="chevron-left" /></Button>
        <Button variant="ghost" aria-label="Следующая страница" disabled={current === last} onClick={() => go(current + 1)}><UiIcon name="chevron-right" /></Button>
      </div>
    </div>
  </section>;
}
