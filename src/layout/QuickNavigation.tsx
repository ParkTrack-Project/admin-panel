import { searchId } from '@/searchId';
import { useId, useState } from 'react';
import { UiIcon, type IconName } from '@/components/UiIcon';
import { Button, Input } from '@/components/UiKit';
import { useModalDialog } from '@/components/useModalDialog';
import type { AppRoute } from '@/router/routes';

type Destination = { route: AppRoute; label: string; icon: IconName };

const keywords: Partial<Record<AppRoute, string>> = {
  dashboard: 'главная обзор сводка статистика',
  cameras: 'видеонаблюдение кадры разметчик камеры',
  zones: 'зоны парковочные места разметка',
  analytics: 'занятость прогноз карта распознавания детекции',
  'detection-lists': 'подборки экспорт архив zip детекции',
  quality: 'качество распознавания фидбек оценки ошибки детекции',
  sources: 'источники данные диагностика',
  users: 'учётные записи сотрудники роли',
  partners: 'партнёры партнеры организации сотрудники доступы',
  profile: 'аккаунт профиль пароль'
};

export default function QuickNavigation({ destinations, route, onClose, onNavigate }: {
  destinations: Destination[]; route: AppRoute; onClose: () => void; onNavigate: (route: AppRoute, cameraId?: number) => void;
}) {
  const [query, setQuery] = useState('');
  const headingId = useId();
  const ref = useModalDialog(true, '[data-quick-search]');
  const cameraId = searchId(query.replace(/^камера\s+/i, ''));
  const words = query.trim().toLocaleLowerCase('ru').split(/\s+/).filter(Boolean);
  const matches = destinations.filter(item => {
    if (cameraId !== undefined) return item.route === 'cameras';
    const search = (item.label + ' ' + (keywords[item.route] ?? '')).toLocaleLowerCase('ru');
    return words.every(word => search.includes(word));
  });

  return <dialog ref={ref} className="quick-navigation" aria-labelledby={headingId}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    onKeyDown={event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-quick-result]')];
      if (!controls.length) return;
      event.preventDefault();
      const index = controls.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowUp' && index === 0) {
        event.currentTarget.querySelector<HTMLElement>('[data-quick-search]')?.focus();
      } else {
        controls[event.key === 'ArrowDown' ? (index + 1) % controls.length
          : index < 0 ? controls.length - 1 : index - 1]?.focus();
      }
    }}>
    <div className="quick-navigation-heading">
      <h2 id={headingId}>Быстрый переход</h2>
      <Button variant="ghost" className="icon-button" aria-label="Закрыть поиск" onClick={onClose}><UiIcon name="x" /></Button>
    </div>
    <form onSubmit={event => { event.preventDefault(); if (matches[0]) onNavigate(matches[0].route, cameraId); }}>
      <label className="registry-search quick-navigation-search">
        <UiIcon name="search" />
        <Input data-quick-search aria-label="Поиск по разделам" placeholder="Раздел или ID камеры" value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
    </form>
    <div className="quick-navigation-results">
      {matches.length ? matches.map(item => <button key={item.route} data-quick-result type="button"
        className="quick-navigation-result" onClick={() => onNavigate(item.route, cameraId)}>
        <UiIcon name={item.icon} /><span>{cameraId !== undefined ? 'Открыть камеру #' + cameraId : item.label}</span>
        {cameraId === undefined && item.route === route ? <small>Текущий раздел</small> : <UiIcon name="arrow-up-right" />}
      </button>) : <p className="empty-state" role="status">Раздел не найден. Попробуйте другое название.</p>}
    </div>
    <p className="small quick-navigation-hint"><kbd>↑</kbd> <kbd>↓</kbd> выбор · <kbd>Enter</kbd> перейти · <kbd>Esc</kbd> закрыть</p>
  </dialog>;
}
