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
import { routeHref, routeQuery, useHashLocation, type AppRoute } from '@/router/routes';
import { formatGlobalRole } from '@/utils/accessLabels';
import { keepTabFocus, tabbableElements } from '@/utils/focus';
import './navigation.css';
import { analyticsTabs, analyticsDashboardHref, readAnalyticsState } from '@/router/analyticsViewState';
import { HeaderActionsContext, HeaderTabsContext, PartnerNamesContext, ShellPageInfoContext, type ShellPageInfo } from './shellPageInfo';
import QuickNavigation from './QuickNavigation';
import SidebarResizeHandle from './SidebarResizeHandle';

function analyticsBreadcrumb(hash: string) {
  const query = routeQuery(hash);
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
  const [tabsHost, setTabsHost] = useState<HTMLDivElement | null>(null);
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(true);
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
  const analytics = readAnalyticsState(route === 'analytics' ? routeQuery(hash) : new URLSearchParams());
  const analyticsDashboard = route === 'analytics' && !detail;
  const mobileTitle = analyticsDashboard ? analyticsTabs.find(([key]) => key === analytics.tab)?.[1] : detail || title;
  const activeSection = route === 'labeler' ? (routeQuery(hash).has('zoneId') ? 'zones' : 'cameras') : route;
  const visibleNavigation = navigationGroups.map(group => ({ ...group, items: group.items.filter(item => canAccessRoute(item.route, session)) }))
    .filter(group => group.items.length > 0);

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
    const background = [main.current, skipLink.current, mobileToggle.current, breadcrumb.current, headerActions.current];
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
    requestAnimationFrame(() => mobileToggle.current?.focus());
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
      } catch { return; }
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

  async function openDestination(destination: AppRoute, focusContent: boolean, cameraId?: number) {
    if (cameraId === undefined && destination === route && info.onBack) {
      setMobileOpen(false);
      await info.onBack();
      return;
    }
    const href = routeHref(destination, cameraId === undefined ? undefined : { cameraId: String(cameraId) });
    if (window.location.hash !== href && !await confirmPendingChanges()) return;
    setMobileOpen(false);
    setConfirmedHash(href);
    if (focusContent) requestAnimationFrame(() => main.current?.focus());
  }

  function followNavigation(event: MouseEvent<HTMLAnchorElement>, destination: AppRoute) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    void openDestination(destination, mobileOpen || event.detail === 0);
  }

  async function changePartner(value: string) {
    const nextPartner = value === 'all' ? undefined : Number(value);
    if (nextPartner === currentPartnerId || !await confirmPendingChanges()) return;
    session.setCurrentPartnerId(nextPartner);
    if (route === 'labeler') setConfirmedHash(routeHref('cameras'));
  }

  function jumpTo(destination: AppRoute, cameraId?: number) {
    setQuickNavigationOpen(false);
    void openDestination(destination, true, cameraId);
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

  const partnerSwitch = (isAdmin || partnerOptions.size > 0) && (
    <label className="admin-partner-switch">
      <UiIcon name="layers" />
      <Select value={currentPartnerId ?? 'all'} aria-label="Организация"
        onChange={event => void changePartner(event.target.value)}>
        {isAdmin && <option value="all">Все организации</option>}
        {[...partnerOptions].map(([id, name]) => <option value={id} key={id}>{name} · #{id}</option>)}
      </Select>
      <UiIcon name="chevron-down" />
    </label>
  );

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
          keepTabFocus(event, tabbableElements(sidebar.current));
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
            aria-label="Открыть меню"
            onClick={() => setMobileOpen(!mobileOpen)}>
            <UiIcon name="menu" />
          </button>
          <strong className="shell-mobile-title">{mobileTitle}</strong>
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
        {route === 'analytics' && <div className="shell-tabs" ref={setTabsHost} />}
        <div className="admin-header-actions" ref={headerActions}>
          <button type="button" className="shell-search-button" title="Быстрый переход по разделам" aria-keyshortcuts="Control+K Meta+K"
            aria-haspopup="dialog" onClick={() => setQuickNavigationOpen(true)}>
            <UiIcon name="search" /><span className="shell-search-label">Поиск</span>{' '}<kbd>Ctrl K</kbd>
          </button>
          <div className="shell-mobile-actions" ref={setActionsHost} />
          {!mobileOpen && partnerSwitch}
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
        {mobileOpen && <button type="button" className="drawer-close" aria-label="Закрыть меню" onClick={closeMobileMenu}>
          <UiIcon name="x" />
        </button>}
        <a className="brand-block" href={routeHref('dashboard')} aria-label="ParkTrack — обзор"
          onClick={event => void followNavigation(event, 'dashboard')}>
          <img className="brand-mark" src="/parktrack.png" alt="" width="32" height="32" />
          <span className="brand-name">ParkTrack</span>
        </a>
        <nav className="admin-nav" aria-label="Основная навигация">
          {visibleNavigation.map(group => (
              <div className="admin-nav-group" key={group.label}>
                <div className="admin-nav-heading">{group.label}</div>
                {group.items.map(item => mobileOpen && item.route === 'analytics' ? (
                  <div key={item.route}>
                    <button type="button" className="admin-nav-item drawer-analytics" aria-expanded={analyticsOpen}
                      aria-controls="analytics-subsections" onClick={() => setAnalyticsOpen(!analyticsOpen)}>
                      <UiIcon name={item.icon} /><span>{item.label}</span>
                      <UiIcon name={analyticsOpen ? 'chevron-down' : 'chevron-right'} />
                    </button>
                    <div id="analytics-subsections" className="drawer-subsections" hidden={!analyticsOpen}>
                      {analyticsTabs.map(([key, label]) => <a key={key} className="admin-nav-item"
                        aria-current={analyticsDashboard && analytics.tab === key ? 'page' : undefined}
                        href={analyticsDashboardHref(key, analytics.filters)}
                        onClick={event => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                          closeMobileMenu();
                        }}>{label}</a>)}
                    </div>
                  </div>
                ) : (
                  <a
                    className="admin-nav-item" key={item.route} href={routeHref(item.route)}
                    data-label={item.label} aria-label={item.label} title={sidebarCollapsed ? item.label : undefined}
                    aria-current={activeSection === item.route ? 'page' : undefined}
                    onClick={event => void followNavigation(event, item.route)}
                  >
                    <UiIcon name={item.icon} />
                    <span className="admin-nav-label">{item.label}</span>
                  </a>
                ))}
              </div>
            ))}
          {mobileOpen && partnerSwitch}
        </nav>
        {mobileOpen && <button type="button" className="admin-nav-item drawer-theme" onClick={toggleTheme}>
          <UiIcon name={theme === 'light' ? 'moon' : 'sun'} />Сменить тему
        </button>}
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
      <SidebarResizeHandle collapsed={sidebarCollapsed} />

      <main id="admin-main" ref={main} tabIndex={-1} className={'admin-content admin-content-' + route}
        key={(session.user?.user_id ?? '') + ':' + (currentPartnerId ?? 'all')}>
        <PartnerNamesContext.Provider value={partnerNameById}>
          <HeaderTabsContext.Provider value={tabsHost}>
            <HeaderActionsContext.Provider value={actionsHost}>
              <ShellPageInfoContext.Provider value={setInfo}>{children}</ShellPageInfoContext.Provider>
            </HeaderActionsContext.Provider>
          </HeaderTabsContext.Provider>
        </PartnerNamesContext.Provider>
      </main>
      {quickNavigationOpen && <QuickNavigation route={activeSection}
        destinations={[...visibleNavigation.flatMap(group => group.items),
          { route: 'profile', label: 'Профиль', icon: 'users' }]}
        onClose={() => setQuickNavigationOpen(false)} onNavigate={jumpTo} />}
    </div>
  );
}
