import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { api, type PartnerResponse } from '@/api/client';
import { useSessionStore } from '@/auth/sessionStore';
import { UiIcon } from '@/components/UiIcon';
import { Select } from '@/components/UiKit';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { readPreference, writePreference } from '@/preferences/localPreferences';
import type { Theme } from '@/preferences/useTheme';
import { canAccessRoute, navigationGroups, routeLabel } from '@/router/appNavigation';
import { confirmPendingChanges, setConfirmedHash } from '@/router/pendingChanges';
import { navigate, routeHref, useHashLocation, type AppRoute } from '@/router/routes';
import { formatGlobalRole } from '@/utils/accessLabels';
import { keepTabFocus, tabbableElements } from '@/utils/focus';
import { PartnerNamesContext, ShellPageInfoContext, type ShellPageInfo } from './shellPageInfo';
import QuickNavigation from './QuickNavigation';

function analyticsBreadcrumb(hash: string) {
  const query = new URLSearchParams(hash.split('?')[1]);
  const detail = [
    { view: 'camera', id: 'cameraId', label: 'Камера' },
    { view: 'zone', id: 'zoneId', label: 'Зона' },
    { view: 'detection', id: 'detectionRunId', label: 'Детекция' }
  ].find(item => query.get('view') === item.view);
  if (!detail) return undefined;
  const id = query.get(detail.id);
  return id && /^\d+$/.test(id) ? detail.label + ' #' + id : undefined;
}

function initialsOf(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase('ru').slice(0, 2);
}

export default function AdminShell({ route, children, theme, toggleTheme }: {
  route: AppRoute; children: ReactNode; theme: Theme; toggleTheme: () => void;
}) {
  const session = useSessionStore();
  const hash = useHashLocation();
  const [collapsed, setCollapsed] = useState(() => readPreference('sidebar') === 'collapsed');
  const [labelerExpanded, setLabelerExpanded] = useState(false);
  const sidebarCollapsed = route === 'labeler' ? !labelerExpanded : collapsed;
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickNavigationOpen, setQuickNavigationOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [partners, setPartners] = useState<PartnerResponse[]>([]);
  const [partnersLoaded, setPartnersLoaded] = useState(false);
  const [info, setInfo] = useState<ShellPageInfo>({});
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);
  const skipLink = useRef<HTMLAnchorElement>(null);
  const breadcrumb = useRef<HTMLDivElement>(null);
  const headerActions = useRef<HTMLDivElement>(null);
  const isAdmin = session.isAdmin();
  const canListPartners = session.hasPermission('admin.partners.view');
  const currentPartnerId = session.currentPartnerId;
  const activeMemberships = session.user?.partner_memberships.filter(membership => membership.is_active !== false) ?? [];
  const partnerNameById = useMemo(() => new Map(partners.map(p => [p.partner_id, p.legal_name])), [partners]);
  const partnerOptions = new Map<number, string>();
  if (isAdmin) {
    for (const partner of partners) {
      if (partner.is_active !== false) partnerOptions.set(partner.partner_id, partner.legal_name);
    }
  }
  for (const membership of activeMemberships) {
    partnerOptions.set(membership.partner_id, partnerNameById.get(membership.partner_id) ?? 'Организация #' + membership.partner_id);
  }
  if (currentPartnerId !== undefined && !partnerOptions.has(currentPartnerId)) {
    partnerOptions.set(currentPartnerId, partnerNameById.get(currentPartnerId) ?? 'Организация #' + currentPartnerId);
  }
  const username = session.user?.full_name || session.user?.email || 'Профиль';
  const roleLabel = formatGlobalRole(session.user?.global_role);
  const detail = info.detail || (route === 'analytics' ? analyticsBreadcrumb(hash) : undefined);
  const title = routeLabel(route);

  useEffect(() => {
    setMobileOpen(false);
    setQuickNavigationOpen(false);
  }, [hash]);

  useEffect(() => {
    if (route !== 'labeler') setLabelerExpanded(false);
  }, [route]);

  useEffect(() => {
    function openSearch(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey
        || event.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]') || mobileOpen) return;
      event.preventDefault();
      setQuickNavigationOpen(true);
    }
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, [mobileOpen]);

  useLayoutEffect(() => {
    if (!mobileOpen) return;
    const narrow = window.matchMedia('(max-width: 760px)');
    if (!narrow.matches) { setMobileOpen(false); return; }
    const background = [main.current, skipLink.current, breadcrumb.current, headerActions.current];
    const previous = background.map(element => ({ element, inert: element?.inert ?? false }));
    for (const element of background) if (element) element.inert = true;
    (sidebar.current?.querySelector<HTMLElement>('a[aria-current="page"]') ?? sidebar.current?.querySelector('a'))?.focus();
    function onResize(event: MediaQueryListEvent) {
      if (!event.matches) setMobileOpen(false);
    }
    narrow.addEventListener('change', onResize);
    return () => {
      for (const { element, inert } of previous) if (element) element.inert = inert;
      narrow.removeEventListener('change', onResize);
    };
  }, [mobileOpen, currentPartnerId]);

  function closeMobileMenu() {
    setMobileOpen(false);
    mobileToggle.current?.focus();
  }

  useEffect(() => {
    if (!canListPartners || partnersLoaded) return;
    const controller = new AbortController();
    async function loadPartners() {
      const all: PartnerResponse[] = [];
      try {
        while (true) {
          const response = await api.partners.list({ top: 100, offset: all.length }, controller.signal);
          all.push(...response.items);
          if (!response.items.length || all.length >= response.total) break;
        }
        if (!controller.signal.aborted) {
          setPartners(all);
          setPartnersLoaded(true);
        }
      } catch {
        // Session memberships still provide the selector when the directory is unavailable.
      }
    }
    void loadPartners();
    return () => controller.abort();
  }, [canListPartners, partnersLoaded, currentPartnerId]);

  function toggleCollapsed() {
    if (route === 'labeler') {
      setLabelerExpanded(value => !value);
      return;
    }
    setCollapsed(!collapsed);
    writePreference('sidebar', collapsed ? 'expanded' : 'collapsed');
  }

  async function followNavigation(event: MouseEvent<HTMLAnchorElement>, destination: AppRoute) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (destination === route && info.onBack) { setMobileOpen(false); info.onBack(); return; }
    if (window.location.hash !== routeHref(destination) && !await confirmPendingChanges()) return;
    const focusContent = mobileOpen || event.detail === 0;
    setMobileOpen(false);
    setConfirmedHash(routeHref(destination));
    if (focusContent) requestAnimationFrame(() => main.current?.focus());
  }

  async function changePartner(value: string) {
    const nextPartner = value === 'all' ? undefined : Number(value);
    if (nextPartner === currentPartnerId || !await confirmPendingChanges()) return;
    session.setCurrentPartnerId(nextPartner);
    if (route === 'labeler') setConfirmedHash(routeHref('cameras'));
  }

  async function jumpTo(destination: AppRoute) {
    setQuickNavigationOpen(false);
    if (destination === route && info.onBack) { info.onBack(); return; }
    if (window.location.hash !== routeHref(destination) && !await confirmPendingChanges()) return;
    setConfirmedHash(routeHref(destination));
    requestAnimationFrame(() => main.current?.focus());
  }

  async function signOut() {
    if (signingOut || !await confirmPendingChanges()) return;
    if (!await useFeedbackStore.getState().confirm({ title: 'Выйти из аккаунта?', message: 'Для продолжения работы нужно будет войти снова.', confirmLabel: 'Выйти', cancelLabel: 'Остаться' })) return;
    setSigningOut(true);
    try {
      await api.auth.logout();
    } catch (error) {
      if (!(error && typeof error === 'object' && 'status' in error && error.status === 401)) {
        useFeedbackStore.getState().warning('Не удалось завершить сессию на сервере.');
      }
    } finally {
      session.logout();
      setConfirmedHash(routeHref('login'));
    }
  }

  return (
    <div
      className="admin-app"
      data-sidebar={sidebarCollapsed ? 'collapsed' : 'expanded'}
      data-mobile-nav={mobileOpen ? 'open' : 'closed'}
      onKeyDown={event => {
        if (!mobileOpen || event.defaultPrevented) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeMobileMenu();
        } else if (event.key === 'Tab' && sidebar.current && mobileToggle.current) {
          keepTabFocus(event, [mobileToggle.current, ...tabbableElements(sidebar.current)]);
        }
      }}
    >
      <a ref={skipLink} className="admin-skip-link" href="#admin-main" onClick={event => {
        event.preventDefault();
        document.getElementById('admin-main')?.focus();
      }}>Перейти к содержимому</a>

      <header className="admin-header">
        <div className="admin-header-location">
          <button type="button" className="shell-icon-button shell-desktop-toggle"
            aria-controls="admin-sidebar" aria-expanded={!sidebarCollapsed}
            aria-label={sidebarCollapsed ? 'Развернуть сайдбар' : 'Свернуть сайдбар'}
            title={sidebarCollapsed ? 'Развернуть сайдбар' : 'Свернуть сайдбар'} onClick={toggleCollapsed}>
            <UiIcon name="panel-left" />
          </button>
          <button ref={mobileToggle} type="button" className="shell-icon-button shell-mobile-toggle"
            aria-controls="admin-sidebar" aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Закрыть меню' : 'Открыть меню'}
            onClick={() => setMobileOpen(!mobileOpen)}>
            <UiIcon name="menu" />
          </button>
          <div className="admin-breadcrumb" ref={breadcrumb}>
            {detail ? (
              <>
                <a href={routeHref(route)} onClick={event => void followNavigation(event, route)}>{title}</a>
                <span aria-hidden="true">/</span>
                <strong title={detail}>{detail}</strong>
              </>
            ) : <strong>{title}</strong>}
            {info.count !== undefined && <span className="admin-route-count"><span className="visually-hidden">Записей: </span>{info.count}</span>}
          </div>
        </div>
        <div className="admin-header-actions" ref={headerActions}>
          <button type="button" className="shell-search-button" title="Быстрый переход по разделам" aria-keyshortcuts="Control+K Meta+K"
            aria-haspopup="dialog" onClick={() => setQuickNavigationOpen(true)}>
            <UiIcon name="search" /><span className="shell-search-label">Поиск</span>{' '}<kbd>Ctrl K</kbd>
          </button>
          {(isAdmin || partnerOptions.size > 0) && (
            <label className="admin-partner-switch">
              <span>Организация</span>
              <Select value={currentPartnerId ?? 'all'} aria-label="Организация"
                onChange={event => void changePartner(event.target.value)}>
                {isAdmin && <option value="all">Все организации</option>}
                {[...partnerOptions].map(([id, name]) => <option value={id} key={id}>{name}</option>)}
              </Select>
            </label>
          )}
          <button type="button" className="shell-icon-button shell-theme-toggle"
            aria-label={theme === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему'}
            title={theme === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему'} onClick={toggleTheme}>
            <UiIcon name={theme === 'light' ? 'moon' : 'sun'} />
          </button>
        </div>
      </header>

      {mobileOpen && <button className="admin-mobile-backdrop" type="button" tabIndex={-1}
        aria-label="Закрыть меню вне панели" onClick={closeMobileMenu} />}
      <aside className="admin-sidebar" id="admin-sidebar" ref={sidebar}>
        <a className="brand-block" href={routeHref('dashboard')} aria-label="ParkTrack — обзор"
          onClick={event => void followNavigation(event, 'dashboard')}>
          <img className="brand-mark" src="/parktrack.png" alt="" width="32" height="32" />
          <span className="brand-name">ParkTrack</span>
        </a>
        <nav className="admin-nav" aria-label="Основная навигация">
          {navigationGroups.map(group => {
            const items = group.items.filter(item => canAccessRoute(item.route, session));
            if (!items.length) return null;
            return (
              <div className="admin-nav-group" key={group.label}>
                <div className="admin-nav-heading">{group.label}</div>
                {items.map(item => (
                  <a
                    className="admin-nav-item" key={item.route} href={routeHref(item.route)}
                    data-label={item.label} aria-label={item.label} title={sidebarCollapsed ? item.label : undefined}
                    aria-current={route === item.route || (route === 'labeler' && item.route ===
                      (new URLSearchParams(hash.split('?')[1]).has('zoneId') ? 'zones' : 'cameras')) ? 'page' : undefined}
                    onClick={event => void followNavigation(event, item.route)}
                  >
                    <UiIcon name={item.icon} />
                    <span className="admin-nav-label">{item.label}</span>
                  </a>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="admin-profile admin-profile-direct">
          <a className="admin-profile-link" href={routeHref('profile')} title={username} onClick={event => void followNavigation(event, 'profile')}>
            <span className="visually-hidden">Мой профиль — </span>
            <span className="admin-avatar" aria-hidden="true">{initialsOf(username)}</span>
            <span className="admin-profile-label">
              <strong>{username}</strong>
              <span>{roleLabel}</span>
            </span>
          </a>
          <button className="admin-profile-logout" type="button" title="Выйти из аккаунта" aria-label="Выйти из аккаунта" disabled={signingOut} onClick={() => void signOut()}><UiIcon name="log-out" /></button>
        </div>
      </aside>

      <main id="admin-main" ref={main} tabIndex={-1} className={'admin-content admin-content-' + route}
        key={(session.user?.user_id ?? '') + ':' + (currentPartnerId ?? 'all')}>
        <PartnerNamesContext.Provider value={partnerNameById}>
          <ShellPageInfoContext.Provider value={setInfo}>{children}</ShellPageInfoContext.Provider>
        </PartnerNamesContext.Provider>
      </main>
      {quickNavigationOpen && <QuickNavigation route={route}
        destinations={[...navigationGroups.flatMap(group => group.items).filter(item => canAccessRoute(item.route, session)),
          { route: 'profile', label: 'Профиль', icon: 'users' }]}
        onClose={() => setQuickNavigationOpen(false)} onNavigate={destination => void jumpTo(destination)} />}
    </div>
  );
}
