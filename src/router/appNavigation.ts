import { canViewDetectionQuality, hasPartnerMemberGrant, type useSessionStore } from '@/auth/sessionStore';
import type { IconName } from '@/components/UiIcon';
import type { AppRoute } from './routes';

type Session = ReturnType<typeof useSessionStore.getState>;
type NavigationItem = { route: AppRoute; label: string; icon: IconName };

export const navigationGroups: { label: string; items: NavigationItem[] }[] = [
  {
    label: 'Рабочее пространство',
    items: [
      { route: 'dashboard', label: 'Обзор', icon: 'layout-dashboard' },
      { route: 'cameras', label: 'Камеры', icon: 'video' },
      { route: 'zones', label: 'Парковки', icon: 'panels-top-left' },
      { route: 'analytics', label: 'Аналитика', icon: 'chart-no-axes-combined' },
      { route: 'detection-lists', label: 'Мои списки', icon: 'database' }
    ]
  },
  {
    label: 'Управление',
    items: [
      { route: 'sources', label: 'Источники', icon: 'database' },
      { route: 'quality', label: 'Качество', icon: 'chart-no-axes-combined' },
      { route: 'users', label: 'Пользователи', icon: 'users' },
      { route: 'partners', label: 'Организации', icon: 'building' }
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
