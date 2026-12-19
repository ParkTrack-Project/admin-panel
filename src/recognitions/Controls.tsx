import { searchId } from '@/searchId';
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useModalDialog } from '@/components/useModalDialog';
import type { Camera } from '@/api/cameras';
import { collections, addDetectionListBatches, type DetectionList } from '@/api/detectionCollections';
import { defaults, periodFor, readLists, type Filters, type Period } from './data';
import sprite from './icons.svg';

export function Icon({ name, size = 17 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <use href={sprite + '#' + name} />
    </svg>
  );
}
export const down = <Icon name="ChevronDown" size={15} />;
export function Check({
  mixed = false,
  checked,
  label,
  change,
  disabled,
}: {
  checked: boolean;
  mixed?: boolean;
  label: string;
  change: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <span className="cb">
      <input
        type="checkbox"
        ref={(node) => { if (node) node.indeterminate = mixed; }}
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => change(e.target.checked)}
      />
      <Icon name="Check" size={15} />
    </span>
  );
}
export function toggle<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter((v) => v !== item) : [...items, item];
}
export const titles = {
  camera: 'Выбор камеры',
  period: 'Выбор периода',
  filters: 'Фильтры',
  lists: 'Добавить в списки',
  times: 'Список распознаваний',
  params: 'Параметры распознавания',
  keys: 'Горячие клавиши',
  zoom: 'Масштаб',
  download: 'Скачать кадр',
  export: 'Экспорт распознаваний',
};
export type PanelName = keyof typeof titles;
export type Open = (name: PanelName, anchor?: HTMLElement) => void;
export type Close = () => void;

export function Panel({
  name,
  anchor,
  close,
  children,
}: {
  name: PanelName;
  anchor?: HTMLElement;
  close: Close;
  children: ReactNode;
}) {
  const ref = useModalDialog(true, 'input[type=search], input[type=number], .header button');
  const modal = !anchor || name === 'keys' || name === 'times';
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !anchor || modal) return;
    function position() {
      if (!dialog || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const x = ['download', 'export', 'lists', 'params', 'zoom'].includes(name)
        ? rect.right - dialog.offsetWidth
        : rect.left;
      dialog.style.left = Math.max(12, Math.min(x, innerWidth - dialog.offsetWidth - 12)) + 'px';
      const y =
        rect.bottom + 8 + dialog.offsetHeight > innerHeight - 12 ? rect.top - dialog.offsetHeight - 8 : rect.bottom + 8;
      dialog.style.top = Math.max(12, Math.min(y, innerHeight - dialog.offsetHeight - 12)) + 'px';
    }
    const observer = new ResizeObserver(position);
    observer.observe(dialog);
    window.addEventListener('resize', position);
    position();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [ref, anchor, name, modal]);
  const kind = name === 'times' ? 'records times' : name === 'lists' ? 'listpick' : name === 'download' ? 'dl' : name;
  return (
    <dialog
      ref={ref}
      className={(modal ? 'sheet ' : 'popover ') + kind}
      aria-label={titles[name]}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
      }}
    >
      <div className="header">
        <h2>{titles[name]}</h2>
        <button className="icon" aria-label="Закрыть" onClick={close}>
          <Icon name="X" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Search({ value, change, label }: { value: string; change: (v: string) => void; label: string }) {
  return (
    <div className="input-icon">
      <Icon name="Search" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </div>
  );
}
export function CameraPicker({
  cameras,
  current,
  choose,
}: {
  cameras: Camera[];
  current: number;
  choose: (id: number) => void;
}) {
  const [q, set] = useState('');
  const id = searchId(q);
  const found = cameras.filter((c) =>
    id === undefined ? c.title.toLowerCase().includes(q.trim().toLowerCase()) : c.camera_id === id,
  );
  return (
    <div
      className="col"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement && found.length) choose(found[0].camera_id);
      }}
    >
      <Search label="Поиск по названию или номеру" value={q} change={set} />
      <div className="list">
        {found.map((c) => (
          <button
            key={c.camera_id}
            className={'item ' + (current === c.camera_id ? 'sel' : '')}
            onClick={() => choose(c.camera_id)}
          >
            <span className="lead">
              <Icon name="Video" />
            </span>
            <span className="grow">
              <b>{c.title}</b>
              <small>Камера № {c.camera_id}</small>
            </span>
            {current === c.camera_id && <Icon name="Check" />}
          </button>
        ))}
        {!found.length && <p className="empty">Камер с таким названием нет</p>}
      </div>
    </div>
  );
}
export function PeriodPicker({ period, apply }: { period: Period; apply: (period: Period) => void }) {
  const [draft, set] = useState(period);
  const invalid =
    !draft.all &&
    (!draft.from ||
      !draft.to ||
      draft.from > draft.to ||
      [draft.from, draft.to].some((v) => !Number.isFinite(Date.parse(v))));
  return (
    <>
      <div className="row quick">
        {['Сегодня', 'Вчера', '7 дней', '30 дней', 'Всё время'].map((label, j) => (
          <button
            key={label}
            className={j === 4 && draft.all ? 'chosen' : 'ghost'}
            onClick={() => set(j === 4 ? { ...draft, all: true } : periodFor([1, 1, 7, 30][j], j === 1))}
          >
            {label}
          </button>
        ))}
      </div>
      {draft.all ? (
        <div className="sub row">
          <Icon name="CalendarDays" />
          Без ограничения по датам и времени
        </div>
      ) : (
        <>
          {(['from', 'to'] as const).map((key) => (
            <div key={key} className="dategrid">
              {['date', 'time'].map((type, index) => (
                <label className="fieldgroup" key={type}>
                  <span>{(key === 'from' ? ['Дата начала', 'Время с'] : ['Дата окончания', 'Время до'])[index]}</span>
                  <input
                    type={type}
                    value={draft[key].split('T')[index]}
                    onChange={(e) => {
                      const parts = draft[key].split('T');
                      parts[index] = e.target.value;
                      set({ ...draft, [key]: parts.join('T') });
                    }}
                  />
                </label>
              ))}
            </div>
          ))}
          <div className="note row g6">
            <Icon name="Clock" />
            Время распознавания · МСК (UTC+3)
          </div>
        </>
      )}
      {invalid && <span role="alert">Проверьте даты и время</span>}
      <div className="foot">
        <button className="ghost" onClick={() => set(periodFor())}>
          Сбросить
        </button>
        <button className="primary" disabled={invalid} onClick={() => apply(draft)}>
          Применить
        </button>
      </div>
    </>
  );
}

const options = [
  [
    'status',
    'Статус обработки',
    [
      ['', 'Любой'],
      ['success', 'Успешно'],
      ['failed', 'Ошибка'],
      ['partial', 'Частично'],
    ],
  ],
  [
    'availability',
    'Свободные места',
    [
      ['', 'Неважно'],
      ['free', 'Есть свободные'],
      ['vacant', 'Все свободны'],
      ['occupied', 'Все заняты'],
    ],
  ],
  [
    'confidence',
    'Уверенность модели',
    [
      ['', 'Любая'],
      ['low', 'Ниже 50%'],
      ['medium', '50–79%'],
      ['high', '80% и выше'],
    ],
  ],
] as const;

function ListOptions({
  lists,
  selected,
  change,
}: {
  lists: DetectionList[];
  selected: number[];
  change: (ids: number[]) => void;
}) {
  const [query, set] = useState('');
  const id = searchId(query);
  const results = lists.filter((l) => id !== undefined ? l.list_id === id : l.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <Search label="Название или ID списка" value={query} change={set} />
      <div className="list">
        {results.map((l) => (
          <label className={'opt ' + (selected.includes(l.list_id) ? 'sel' : '')} key={l.list_id}>
            <Check
              label={l.name}
              checked={selected.includes(l.list_id)}
              change={() => change(toggle(selected, l.list_id))}
            />
            <span className="grow">{l.name} · #{l.list_id}</span>
            <small>{l.items_count}</small>
          </label>
        ))}
        {!results.length && <small>Списки не найдены</small>}
      </div>
    </>
  );
}

export function FilterPicker({
  value,
  apply,
  lists,
}: {
  value: Filters;
  apply: (f: Filters) => void;
  lists: DetectionList[];
}) {
  const [f, set] = useState(value);
  return (
    <>
      <div className="advanced-filters">
        {options.map(([field, label, choices]) => (
          <label className="fieldgroup" key={field}>
            <span>{label}</span>
            <span className="select">
              <select value={f[field]} onChange={(e) => set({ ...f, [field]: e.target.value })}>
                {choices.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
              {down}
            </span>
          </label>
        ))}
      </div>
      <div className="rule" />
      <div className="fieldgroup">
        <span>Моя оценка</span>
        <div className="rating-choices">
          {[
            ['', 'Все'],
            ['rated', 'С оценками'],
            ['unrated', 'Без оценок'],
          ].map(([v, t]) => (
            <label key={v} className="rating-choice">
              <input
                type="radio"
                name="review-status"
                checked={f.rating === v}
                onChange={() => set({ ...f, rating: v, errors: v !== 'unrated' && f.errors })}
              />
              <span>{t}</span>
            </label>
          ))}
        </div>
      </div>
      <label className="box">
        <Check
          label="Отмечены ошибки в оценке"
          checked={f.errors}
          disabled={f.rating === 'unrated'}
          change={(errors) => set({ ...f, errors })}
        />
        Отмечены ошибки в оценке
      </label>
      <div className="rule" />
      <div className="filter-lists">
        <b>Мои списки</b>
        <ListOptions lists={lists} selected={f.lists} change={(ids) => set({ ...f, lists: ids })} />
      </div>
      <div className="foot">
        <button onClick={() => set(defaults)} className="ghost">
          Сбросить
        </button>
        <button className="primary" onClick={() => apply(f)}>
          Применить
        </button>
      </div>
    </>
  );
}

export function ListPicker({
  ids,
  lists,
  saved,
  close,
  single,
}: {
  ids: string[];
  lists: DetectionList[];
  saved: () => void;
  close: Close;
  single: boolean;
}) {
  const [initial, setInitial] = useState<number[]>();
  const [selected, set] = useState<number[]>([]);
  const [created, append] = useState<DetectionList[]>([]);
  const [name, rename] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const id = single ? ids[0] : undefined;
  useEffect(() => {
    const controller = new AbortController();
    if (!id) {
      setInitial([]);
      return;
    }
    readLists(controller.signal, id)
      .then((rows) => {
        if (!controller.signal.aborted) {
          const checked = rows.map((l) => l.list_id);
          set(checked);
          setInitial(checked);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [id]);
  async function submit() {
    setBusy(true);
    fail('');
    try {
      if (name != null) {
        const list = await collections.create({ name: name.trim(), description: null });
        append([...created, list]);
        set([...selected, list.list_id]);
        rename(undefined);
      } else if (initial) {
        for (const list of selected.filter((l) => !initial.includes(l))) {
          const result = await addDetectionListBatches(list, ids.map(Number));
          if (result.failed.length) throw result.error;
        }
        if (id)
          for (const list of initial.filter((l) => !selected.includes(l))) {
            await collections.removeItem(list, Number(id));
            setInitial((prev) => prev?.filter((l) => l !== list));
          }
        saved();
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Не удалось сохранить списки');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {name != null ? (
        <label className="fieldgroup">
          Название списка
          <input
            autoFocus
            maxLength={45}
            value={name}
            onChange={(e) => rename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim() && !busy) void submit();
            }}
          />
        </label>
      ) : initial ? (
        <>
          {!single && <div className="sub">Выбрано распознаваний · {ids.length}</div>}
          <ListOptions lists={[...lists, ...created]} selected={selected} change={set} />
          <div className="between">
            <small>Выбрано списков · {selected.length}</small>
            <button className="link" onClick={() => rename('')}>
              <Icon name="Plus" />
              Новый список
            </button>
          </div>
        </>
      ) : (
        !error && 'Загрузка…'
      )}
      {error && <span role="alert">{error}</span>}
      <div className="foot">
        <button className="ghost" disabled={busy} onClick={() => (name == null ? close() : rename(undefined))}>
          {name == null ? 'Отмена' : 'Назад'}
        </button>
        <button
          className="primary"
          disabled={busy || !initial || (name != null ? !name.trim() : !single && !selected.length)}
          onClick={submit}
        >
          {name != null ? 'Создать и выбрать' : single ? 'Сохранить' : 'Добавить'}
        </button>
      </div>
    </>
  );
}
