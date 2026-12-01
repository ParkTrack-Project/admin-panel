import { useEffect, useState } from 'react';

export const appRoutes = [
  'dashboard',
  'profile',
  'users',
  'partners',
  'analytics',
  'cameras',
  'zones',
  'sources',
  'labeler',
  'login',
  'register',
  'password-reset'
] as const;

export type AppRoute = typeof appRoutes[number];

const routeSet = new Set<string>(appRoutes);

export function routeFromHash(hash = window.location.hash): AppRoute {
  const raw = hash.replace(/^#\/?/, '').split('?')[0].trim();
  if (!raw) return 'dashboard';
  return routeSet.has(raw) ? raw as AppRoute : 'dashboard';
}

export function routeHref(route: AppRoute) {
  return route === 'dashboard' ? '#/' : `#/${route}`;
}

export function navigate(route: AppRoute) {
  window.location.hash = routeHref(route);
}

export function useHashLocation() {
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHashChange);
    onHashChange();
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return hash;
}

export function useHashRoute() {
  return routeFromHash(useHashLocation());
}
