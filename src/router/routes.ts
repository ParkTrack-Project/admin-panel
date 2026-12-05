import { useEffect, useState } from 'react';
import { confirmPendingChanges, consumeConfirmedHash } from './pendingChanges';

export const appRoutes = [
  'dashboard',
  'profile',
  'users',
  'partners',
  'analytics',
  'detection-lists',
  'quality',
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

export function routeHref(route: AppRoute, query?: Record<string, string>) {
  const path = route === 'dashboard' ? '#/' : `#/${route}`;
  return query ? `${path}?${new URLSearchParams(query)}` : path;
}

export function routeQuery(hash = window.location.hash) {
  return new URLSearchParams(hash.split('?')[1]);
}

export function navigate(route: AppRoute) {
  window.location.hash = routeHref(route);
}

export function useHashLocation(guardLabeler = false) {
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    let current = window.location.hash;
    let confirming = false;
    async function onHashChange() {
      const next = window.location.hash;
      const confirmed = guardLabeler && consumeConfirmedHash(next);
      if (current === next) return;
      if (guardLabeler && routeFromHash(current) === 'labeler' && !confirmed) {
        if (confirming) return;
        confirming = true;
        const accepted = await confirmPendingChanges();
        confirming = false;
        if (!accepted) {
          history.replaceState(history.state, '', current || `${window.location.pathname}${window.location.search}`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
          return;
        }
      }
      current = window.location.hash;
      setHash(current);
    }
    window.addEventListener('hashchange', onHashChange);
    setHash(current);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [guardLabeler]);

  return hash;
}
