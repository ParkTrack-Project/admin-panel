import AppErrorBoundary from '@/components/AppErrorBoundary';
import TopBar from '@/components/TopBar';
import Sidebar from '@/components/Sidebar';
import { handleWorkspaceHistory } from '@/components/GeometryControls';
import { DataState } from '@/components/UiKit';
import { useStore } from '@/store/useStore';
import AdminShell from '@/layout/AdminShell';
import { useTheme } from '@/preferences/useTheme';
import { canAccessRoute } from '@/router/appNavigation';
import { usePendingChanges, setConfirmedHash } from '@/router/pendingChanges';
import AccessStatePage from '@/pages/AccessStatePage';
import AuthPage from '@/pages/AuthPage';
import DashboardPage from '@/pages/DashboardPage';
import PartnersAdminPage from '@/pages/PartnersAdminPage';
import PasswordResetPage from '@/pages/PasswordResetPage';
import ProfilePage from '@/pages/ProfilePage';
import SourcesPage from '@/pages/SourcesPage';
import UsersAdminPage from '@/pages/UsersAdminPage';
import ZonesAdminPage from '@/pages/ZonesAdminPage';
import LinkedZoneWorkspace from '@/pages/LinkedZoneWorkspace';
import { AppRoute, routeFromHash, routeHref, routeQuery, useHashLocation } from '@/router/routes';
import { useSessionStore } from '@/auth/sessionStore';
import { api, apiConfig } from '@/api/client';
import { ApiRequestError } from '@/api/http';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { zoneHasEdits } from '@/geometry/zoneEdits';
import type { ViewMode } from '@/types';
import { navigate } from '@/router/routes';
import GlobalFeedbackHost from '@/feedback/GlobalFeedbackHost';

const AnalyticsPage = lazy(() => import('@/pages/AnalyticsPage'));
const DetectionListsPage = lazy(() => import('@/pages/DetectionListsPage'));
const DetectionQualityPage = lazy(() => import('@/pages/DetectionQualityPage'));
const CamerasPage = lazy(() => import('@/components/CamerasPage'));
const CameraMapSelector = lazy(() => import('@/components/CameraMapSelector'));
const ZoneMapSelector = lazy(() => import('@/components/ZoneMapSelector'));
const ImageViewport = lazy(() => import('@/components/ImageViewport'));

export default function App() {
  const appearance = useTheme();
  const hash = useHashLocation(true);
  const route = routeFromHash(hash);
  const sessionUser = useSessionStore(state => state.user);
  const sessionAccessToken = useSessionStore(state => state.accessToken);
  const sessionValidating = useSessionStore(state => state.validating);
  const canOpenRoute = useSessionStore(state => canAccessRoute(route, state));
  const sessionLogout = useSessionStore(state => state.logout);
  const sessionSetSession = useSessionStore(state => state.setSession);
  const sessionSetValidating = useSessionStore(state => state.setValidating);
  const viewMode = useStore(state => state.viewMode);
  const apiBase = useStore(state => state.apiBase);
  const token = useStore(state => state.token);
  const setViewMode = useStore(state => state.setViewMode);
  const hasPolygonDraft = useStore(state => Boolean(state.zoneDraft?.length)
    || state.zones.some(zone => zoneHasEdits(zone, state.savedZones)));
  usePendingChanges(route === 'labeler' && hasPolygonDraft);
  const previousRoute = useRef(route);
  useEffect(() => {
    if (previousRoute.current === 'labeler' && route !== 'labeler') useStore.getState().discardZoneEdits();
    previousRoute.current = route;
  }, [route]);
  const validatedTokenRef = useRef<string | undefined>(undefined);
  const effectiveToken = sessionAccessToken || token;
  const shouldValidateSession = Boolean(
    sessionAccessToken
    && sessionUser
    && validatedTokenRef.current !== sessionAccessToken
  );

  apiConfig.set(apiBase, effectiveToken);

  useEffect(() => {
    apiConfig.set(apiBase, effectiveToken);
  }, [apiBase, effectiveToken]);

  useEffect(() => {
    apiConfig.setUnauthorizedHandler(() => {
      sessionLogout();
      setConfirmedHash(routeHref('login'));
    });
    return () => apiConfig.setUnauthorizedHandler(undefined);
  }, [sessionLogout]);

  useEffect(() => {
    let cancelled = false;

    async function validateSession() {
      if (!sessionAccessToken || !sessionUser) {
        validatedTokenRef.current = sessionAccessToken;
        return;
      }
      if (validatedTokenRef.current === sessionAccessToken) return;

      sessionSetValidating(true);
      try {
        const profile = await api.auth.me();
        if (cancelled) return;
        validatedTokenRef.current = sessionAccessToken;
        sessionSetSession({
          accessToken: sessionAccessToken,
          user: {
            ...profile,
            permissions: profile.permissions ?? [],
            partner_memberships: profile.partner_memberships ?? []
          }
        });
      } catch (error: any) {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          validatedTokenRef.current = undefined;
          sessionLogout();
          navigate('login');
          return;
        }
        validatedTokenRef.current = sessionAccessToken;
      } finally {
        if (!cancelled) {
          sessionSetValidating(false);
        }
      }
    }

    validateSession();
    return () => {
      cancelled = true;
    };
  }, [apiBase, sessionAccessToken, sessionUser, sessionLogout, sessionSetSession, sessionSetValidating]);

  useEffect(() => {
    if ((route === 'login' || route === 'register') && sessionUser) {
      navigate('dashboard');
    }
  }, [route, sessionUser]);

  useEffect(() => {
    if (route === 'labeler' && viewMode === 'cameras') {
      setViewMode('labeler');
    }
  }, [route, viewMode, setViewMode]);

  useEffect(() => {
    if (route === 'labeler' && !routeQuery(hash).get('zoneId') && !useStore.getState().cameraId) {
      navigate('cameras');
    }
  }, [route, hash]);

  let content: React.ReactNode;

  if (route === 'login' || route === 'register' || route === 'password-reset') {
    content = (
      <AppErrorBoundary>
        {route === 'password-reset' ? <PasswordResetPage /> : <AuthPage mode={route} />}
      </AppErrorBoundary>
    );
  } else if (sessionValidating || shouldValidateSession) {
    content = (
      <AccessStatePage
        title="Проверяем сессию"
        subtitle="Подтягиваем профиль и права доступа из API."
        actionLabel="Ко входу"
        actionRoute="login"
      />
    );
  } else if (!sessionUser) {
    content = (
      <AppErrorBoundary>
        <AuthPage mode="login" />
      </AppErrorBoundary>
    );
  } else {
    if (!canOpenRoute) {
      content = (
        <AdminShell route={route} {...appearance}>
          <AccessStatePage
            title="Доступ ограничен"
            subtitle="Для этого раздела у текущей сессии недостаточно прав."
            actionLabel="Открыть профиль"
            actionRoute="profile"
          />
        </AdminShell>
      );
    } else {
      content = (
        <AdminShell route={route} {...appearance}>
          <AppErrorBoundary>
            <Suspense fallback={<DataState tone="loading">Загрузка раздела…</DataState>}>
              {renderRoute(route, viewMode, hash)}
            </Suspense>
          </AppErrorBoundary>
        </AdminShell>
      );
    }
  }

  return (
    <>
      {content}
      <GlobalFeedbackHost />
    </>
  );
}

function renderRoute(route: AppRoute, viewMode: ViewMode, hash: string) {
  if (route === 'dashboard') return <DashboardPage />;
  if (route === 'profile') return <ProfilePage />;
  if (route === 'users') return <UsersAdminPage key={hash} />;
  if (route === 'partners') return <PartnersAdminPage />;
  if (route === 'analytics') return <AnalyticsPage />;
  if (route === 'quality') return <DetectionQualityPage />;
  if (route === 'detection-lists') {
    const id = Number(routeQuery(hash).get('listId'));
    return <DetectionListsPage listId={Number.isSafeInteger(id) && id > 0 ? id : undefined} />;
  }
  if (route === 'zones') return <ZonesAdminPage key={hash} />;
  if (route === 'sources') return <SourcesPage />;
  if (route === 'cameras') {
    return (
      <div className="legacy-map-grid camera-map-grid">
        <CamerasPage key={hash} />
      </div>
    );
  }
  if (route === 'labeler') {
    const query = routeQuery(hash);
    const zoneId = query.get('zoneId');
    if (zoneId) return <LinkedZoneWorkspace key={hash} zoneId={zoneId} geometry={query.get('geometry') === 'map' ? 'map' : 'frame'} from={query.get('from')}>
      {returnHref => <LabelingWorkspace viewMode={viewMode} returnHref={returnHref} />}
    </LinkedZoneWorkspace>;
    return <LabelingWorkspace viewMode={viewMode} />;
  }

  return <DashboardPage />;
}

function LabelingWorkspace({ viewMode, returnHref }: { viewMode: ViewMode; returnHref?: string }) {
  const [collapsed, setCollapsed] = useState(false);
  const [frameVisited, setFrameVisited] = useState(viewMode === 'labeler');
  const frameGrid = useRef<HTMLDivElement>(null);
  const previousMode = useRef(viewMode);
  const focusCanvas = useCallback(() => {
    frameGrid.current?.querySelector<HTMLElement>('.image-viewport')?.focus();
  }, []);
  useLayoutEffect(() => {
    if (viewMode === 'labeler' && previousMode.current !== 'labeler') focusCanvas();
    previousMode.current = viewMode;
  }, [viewMode, focusCanvas]);
  useEffect(() => { if (viewMode === 'labeler') setFrameVisited(true); }, [viewMode]);
  return <>
    {(frameVisited || viewMode === 'labeler') && <div ref={frameGrid} className={`legacy-labeler-grid${collapsed ? ' labeler-collapsed' : ''}`} hidden={viewMode !== 'labeler'} onKeyDown={handleWorkspaceHistory}>
      <TopBar returnHref={returnHref} collapsed={collapsed} onTogglePanel={() => setCollapsed(value => !value)} />
      <Sidebar onFocusCanvas={focusCanvas} />
      <ImageViewport />
    </div>}
    {viewMode === 'zoneMapSelector' && <div className="legacy-map-grid labeler-map-grid" onKeyDown={handleWorkspaceHistory}><ZoneMapSelector returnHref={returnHref} /></div>}
    {viewMode === 'cameraMapSelector' && <div className="legacy-map-grid"><CameraMapSelector /></div>}
  </>;
}
