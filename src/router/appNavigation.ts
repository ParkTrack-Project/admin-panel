import type { useSessionStore } from '@/auth/sessionStore';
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
  users: ['admin.users.view', 'partner_members.view'],
  partners: ['admin.partners.view']
};

export function canAccessRoute(route: AppRoute, session: Session) {
  if (route === 'quality') return session.isAdmin() && Boolean(session.user?.permissions.includes('analytics.feedback.view'));
  if (route === 'analytics') {
    return session.isAdmin()
      || session.hasPermission('admin.analytics.view')
      || session.hasPermission('analytics.view')
      || Boolean(session.user?.partner_memberships.some(membership =>
        membership.is_active !== false
        && (session.currentPartnerId === undefined || membership.partner_id === session.currentPartnerId)
      ));
  }
  const permissions = routePermissions[route];
  return !permissions || permissions.some(permission => session.hasPermission(permission));
}

export function routeLabel(route: AppRoute) {
  if (route === 'zones') return 'Зоны';
  if (route === 'profile') return 'Профиль';
  if (route === 'labeler') return 'Разметка зон';
  return navigationGroups.flatMap(group => group.items).find(item => item.route === route)?.label ?? 'Обзор';
}
