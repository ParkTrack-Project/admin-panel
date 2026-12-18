import { Fragment, useEffect, useRef, useState } from 'react';
import { detectionArtifactUrl } from '@/api/detectionArtifacts';
import { confidence, dateLabel, timestamp, type Frame } from './data';
import { Check, down, Icon, toggle } from './Controls';

function Thumbnail({ row }: { row: Frame }) {
  const [broken, set] = useState('');
  const url = detectionArtifactUrl(row, 'raw');
  return url && url !== broken && row.status !== 'failed' ? (
    <img className="thumb" loading="lazy" src={url} alt="" referrerPolicy="no-referrer" onError={() => set(url)} />
  ) : (
    <span className="thumb failed-thumb">
      <Icon name="Image" />
    </span>
  );
}

export function Stream({ more, busy }: { more: () => void; busy: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (busy || !ref.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) {
        observer.disconnect();
        more();
      }
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [more, busy]);
  return (
    <button className="ghost" ref={ref} disabled={busy} onClick={more}>
      {busy ? 'Загрузка…' : 'Загрузить ещё'}
    </button>
  );
}

export function Records({
  rows,
  current,
  select,
  selected,
  check,
  dates,
}: {
  rows: Frame[];
  current?: string;
  select: (id: string) => void;
  selected: string[];
  check: (ids: string[]) => void;
  dates: boolean;
}) {
  const [limit, set] = useState(8);
  const shown = current ? rows.slice(0, limit) : rows;
  const headings = (
    <div className="item labels">
      {['Кадр', 'Время (МСК)', 'Занято / своб.', 'Уверенность', 'Моя оценка'].map((text) => (
        <span key={text}>{text}</span>
      ))}
    </div>
  );
  return (
    <>
      {current ? (
        headings
      ) : (
        <div className="recognition-head">
          <div className="record-check" />
          {headings}
        </div>
      )}
      <div className="record-body">
        {shown.map((row, index) => {
          const failed = row.status === 'failed';
          const ok = row.my_rating === 'correct';
          const status = failed
            ? 'Ошибка обработки'
            : ok
              ? 'Верно'
              : row.my_rating === 'partially_correct'
                ? 'Частично верно'
                : row.my_rating
                  ? 'Есть ошибка'
                  : 'Без оценки';
          const time = timestamp(row);
          const checked = selected.includes(row.id);
          const item = (
            <button className={'item ' + (row.id === current ? 'sel' : '')} onClick={() => select(row.id)}>
              <span className="row">
                <Thumbnail row={row} />
                <b>#{row.id}</b>
              </span>
              <span>{time.slice(11) || '—'}</span>
              <span className="resCol">
                {failed ? '—' : (row.occupied_count ?? '—') + ' / ' + (row.free_count ?? '—')}
              </span>
              <span className="confidence">{confidence(row)}</span>
              <span className={'flag ' + (failed || (row.my_rating && !ok) ? 'fail' : ok ? '' : 'idle')}>{status}</span>
              <Icon name="ChevronRight" size={16} />
            </button>
          );
          return (
            <Fragment key={row.id}>
              {dates && (!index || time.slice(0, 10) !== timestamp(shown[index - 1]).slice(0, 10)) && (
                <div className="record-date">
                  <Icon name="CalendarDays" />
                  <strong>{dateLabel(time)}</strong>
                </div>
              )}
              {current ? (
                item
              ) : (
                <div className={'recognition-row' + (checked ? ' selected' : '')}>
                  <label className="record-check">
                    <Check
                      checked={checked}
                      label={'Выбрать #' + row.id}
                      change={() => check(toggle(selected, row.id))}
                    />
                  </label>
                  {item}
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
      {current && rows.length > limit && <Stream busy={false} more={() => set(limit + 8)} />}
    </>
  );
}

export function Pagination({
  size,
  resize,
  page,
  visit,
  length,
  more,
  busy,
}: {
  size: number;
  resize: (n: number) => void;
  page: number;
  visit: (n: number) => void;
  length: number;
  more: boolean;
  busy: boolean;
}) {
  const count = size ? Math.max(1, Math.ceil(length / size)) : 1;
  const start = Math.max(1, Math.min(page - 1, count - 2));
  const numbers = Array.from({ length: Math.min(3, count) }, (_, i) => start + i);
  if (!more && !numbers.includes(count)) numbers.push(count);
  return (
    <div className="pagination">
      {size ? (
        <nav className="page-nav" aria-label="Страницы распознаваний">
          <button className="page-arrow" disabled={page === 1} aria-label="В начало" onClick={() => visit(1)}>
            <Icon name="ChevronsLeft" />
            <span>В начало</span>
          </button>
          <button className="page-arrow" disabled={page === 1} aria-label="Назад" onClick={() => visit(page - 1)}>
            <Icon name="ChevronLeft" />
            <span>Назад</span>
          </button>
          <div className="page-numbers">
            {numbers.map((n, i) => (
              <Fragment key={n}>
                {i > 0 && numbers[i - 1] + 1 < n && <span>…</span>}
                <button
                  className={'page-number ' + (n === page ? 'chosen' : '')}
                  aria-current={n === page ? 'page' : undefined}
                  onClick={() => visit(n)}
                >
                  {n}
                </button>
              </Fragment>
            ))}
            {more && <span title="Есть ещё страницы">…</span>}
          </div>
          <button
            className="page-arrow"
            disabled={busy || (page >= count && !more)}
            aria-label="Далее"
            onClick={() => visit(page + 1)}
          >
            <Icon name="ChevronRight" />
            <span>Далее</span>
          </button>
          <form
            className="page-jump"
            onSubmit={(e) => {
              e.preventDefault();
              visit(Number(new FormData(e.currentTarget).get('page')));
              e.currentTarget.reset();
            }}
          >
            <input
              type="number"
              aria-label="Перейти на страницу"
              name="page"
              min={1}
              max={more ? undefined : count}
              placeholder="Стр. №"
              required
              disabled={!more && count === 1}
            />
            <button type="submit" className="icon" aria-label="Перейти" disabled={!more && count === 1}>
              <Icon name="ChevronRight" />
            </button>
          </form>
        </nav>
      ) : (
        <small>Показано {length}</small>
      )}
      <label className="page-size">
        <span>Строк на странице</span>
        <span className="select">
          <select id="rows-per-page" value={size} onChange={(e) => resize(Number(e.target.value))}>
            {[10, 20, 50, 100, 0].map((n) => (
              <option key={n} value={n}>
                {n || '∞'}
              </option>
            ))}
          </select>
          {down}
        </span>
      </label>
    </div>
  );
}
