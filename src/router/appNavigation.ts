import { canViewDetectionQuality, hasPartnerMemberGrant, type useSessionStore } from '@/auth/sessionStore';
import type { IconName } from '@/components/UiIcon';
import type { AppRoute } from './routes';

type Session = ReturnType<typeof useSessionStore.getState>;
type NavigationItem = { route: AppRoute; label: string; icon: IconName };

export const navigationGroups: { label: string; items: NavigationItem[] }[] = [
  {
    label: 'Рабочая область',
    items: [
      { route: 'dashboard', label: 'Обзор', icon: 'layout-grid' },
      { route: 'cameras', label: 'Камеры', icon: 'video' },
      { route: 'zones', label: 'Парковки', icon: 'map-pin' },
      { route: 'analytics', label: 'Аналитика', icon: 'chart-no-axes-column' },
      { route: 'detection-lists', label: 'Мои списки', icon: 'bookmark' }
    ]
  },
  {
    label: 'Управление',
    items: [
      { route: 'sources', label: 'Источники', icon: 'database' },
      { route: 'quality', label: 'Качество', icon: 'circle-check' },
      { route: 'users', label: 'Пользователи', icon: 'users' },
      { route: 'partners', label: 'Организации', icon: 'layers' }
    ]
  }
];

const routePermissions: Partial<Record<AppRoute, string[]>> = {
  'detection-lists': ['analytics.view'],
  cameras: ['cameras.view'],
  zones: ['zones.view'],
  sources: ['sources.view'],
  partners: ['admin.partners.view']
};

export function canAccessRoute(route: AppRoute, session: Session) {
  if (route === 'labeler') return session.hasPermission('zones.view') && session.hasPermission('cameras.view');
  if (route === 'quality') return canViewDetectionQuality(session.user);
  if (route === 'users') return session.hasPermission('admin.users.view')
    || hasPartnerMemberGrant(session.user, session.currentPartnerId, 'partner_members.view');
  if (route === 'analytics') {
    return session.isAdmin()
      || session.hasPermission('admin.analytics.view')
      || session.hasPermission('analytics.view');
  }
  const permissions = routePermissions[route];
  return !permissions || permissions.some(permission => session.hasPermission(permission));
}

export function routeLabel(route: AppRoute) {
  if (route === 'zones') return 'Парковки';
  if (route === 'profile') return 'Профиль';
  if (route === 'labeler') return 'Разметка зон';
  return navigationGroups.flatMap(group => group.items).find(item => item.route === route)?.label ?? 'Обзор';
}
