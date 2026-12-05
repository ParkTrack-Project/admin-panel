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

export function routeFromHash(hash = acceptedHash): AppRoute {
  const raw = hash.replace(/^#\/?/, '').split('?')[0].trim();
  if (!raw) return 'dashboard';
  return routeSet.has(raw) ? raw as AppRoute : 'dashboard';
}

export function routeHref(route: AppRoute, query?: Record<string, string>) {
  const path = route === 'dashboard' ? '#/' : `#/${route}`;
  return query ? `${path}?${new URLSearchParams(query)}` : path;
}

export function routeQuery(hash = acceptedHash) {
  return new URLSearchParams(hash.split('?')[1]);
}

export function navigate(route: AppRoute) {
  window.location.hash = routeHref(route);
}

let acceptedHash = typeof window === 'undefined' ? '' : window.location.hash;
const acceptedHashEvent = 'parktrack:accepted-hash';

export function useHashLocation(guardPending = false) {
  const [hash, setHash] = useState(() => acceptedHash);

  useEffect(() => {
    if (!guardPending) {
      const update = () => setHash(acceptedHash);
      window.addEventListener(acceptedHashEvent, update);
      update();
      return () => window.removeEventListener(acceptedHashEvent, update);
    }
    let current = acceptedHash;
    let confirming = false;
    async function onHashChange() {
      const next = window.location.hash;
      const confirmed = consumeConfirmedHash(next);
      if (current === next) return;
      if (!confirmed) {
        if (confirming) return;
        const confirmation = confirmPendingChanges();
        if (confirmation !== true) {
          confirming = true;
          const accepted = await confirmation;
          confirming = false;
          if (!accepted) {
            history.replaceState(history.state, '', current || `${window.location.pathname}${window.location.search}`);
            return;
          }
        }
      }
      current = window.location.hash;
      acceptedHash = current;
      setHash(current);
      window.dispatchEvent(new Event(acceptedHashEvent));
    }
    window.addEventListener('hashchange', onHashChange);
    void onHashChange();
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [guardPending]);

  return hash;
}
