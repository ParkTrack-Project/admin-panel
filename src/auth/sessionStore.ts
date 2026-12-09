import { create } from 'zustand';
import type { SessionUser } from '@/types';
import { abortContextReads, apiConfig } from '@/api/http';
import { readPreference, writePreference } from '@/preferences/localPreferences';
import { useStore } from '@/store/useStore';

const STORAGE_KEY = 'parktrack.session.v1';

type SessionSnapshot = {
  accessToken?: string;
  user?: SessionUser;
  currentPartnerId?: number;
};

type SessionState = SessionSnapshot & {
  hydrated: boolean;
  validating: boolean;
  setSession: (snapshot: SessionSnapshot) => void;
  setCurrentPartnerId: (partnerId?: number) => void;
  setValidating: (validating: boolean) => void;
  logout: () => void;
  hasPermission: (permission: string) => boolean;
  isAdmin: () => boolean;
};

type StoredSessionUser = SessionUser & {
  global_roles?: string[];
};

function normalizeGlobalRole(role?: string) {
  const normalized = role?.trim().toLowerCase().replace(/^globalrole\./, '');
  return normalized === 'admin' ? 'admin' : 'user';
}

function normalizeStoredUser(user?: StoredSessionUser): SessionUser | undefined {
  if (!user) return undefined;
  return {
    ...user,
    global_role: normalizeGlobalRole(user.global_role ?? user.global_roles?.[0]),
    permissions: user.permissions ?? [],
    partner_memberships: user.partner_memberships ?? []
  };
}

function loadStoredSession(): SessionSnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SessionSnapshot & { user?: StoredSessionUser };
    if (parsed.accessToken === 'dev-admin-token') {
      localStorage.removeItem(STORAGE_KEY);
      return {};
    }
    return {
      ...parsed,
      user: normalizeStoredUser(parsed.user)
    };
  } catch {
    return {};
  }
}

function storeSession(snapshot: SessionSnapshot) {
  if (!snapshot.accessToken || !snapshot.user) {
    localStorage.removeItem(STORAGE_KEY);
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
}

function activeMembershipsOf(user?: SessionUser) {
  return (user?.partner_memberships ?? []).filter(membership => membership.is_active !== false);
}

function resetWorkspace() {
  const { apiBase, setImage } = useStore.getState();
  setImage(undefined);
  useStore.setState({ ...useStore.getInitialState(), apiBase, token: undefined });
}

function partnerPreferenceKey(user: SessionUser) {
  return `partner.${apiConfig.get().baseUrl}.${user.user_id}`;
}

function storedPartner(user?: SessionUser) {
  if (!user) return undefined;
  const stored = readPreference(partnerPreferenceKey(user));
  if (!stored || stored === 'all') return undefined;
  const id = Number(stored);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function hasAdminRole(user?: SessionUser) {
  return normalizeGlobalRole(user?.global_role) === 'admin';
}

export function canViewDetectionQuality(user?: SessionUser) {
  return hasAdminRole(user) && Boolean(user?.permissions.includes('analytics.feedback.view'));
}

export function hasPartnerMemberGrant(user: SessionUser | undefined, partnerId: number | undefined, permission: string) {
  if (partnerId === undefined || !user) return false;
  return hasAdminRole(user) || activeMembershipsOf(user).some(membership =>
    membership.partner_id === partnerId && membership.permissions.includes(permission));
}

function normalizeCurrentPartnerId(snapshot: SessionSnapshot) {
  if (!snapshot.user) return undefined;

  const memberships = activeMembershipsOf(snapshot.user);
  const isAdmin = hasAdminRole(snapshot.user);

  if (snapshot.currentPartnerId !== undefined) {
    const hasMembership = memberships.some(membership => membership.partner_id === snapshot.currentPartnerId);
    if (hasMembership || isAdmin) {
      return snapshot.currentPartnerId;
    }
  }

  if (isAdmin) {
    return undefined;
  }

  return memberships[0]?.partner_id;
}

const initialSession = loadStoredSession();

export const useSessionStore = create<SessionState>((set, get) => ({
  ...initialSession,
  currentPartnerId: normalizeCurrentPartnerId(initialSession),
  hydrated: true,
  validating: false,

  setSession(snapshot) {
    const normalizedUser = normalizeStoredUser(snapshot.user);
    const previous = get();
    const previousPartner = previous.user?.user_id === normalizedUser?.user_id
      ? previous.currentPartnerId
      : storedPartner(normalizedUser);
    const nextSnapshot = {
      accessToken: snapshot.accessToken,
      user: normalizedUser,
      currentPartnerId: normalizeCurrentPartnerId({
        ...snapshot,
        user: normalizedUser,
        currentPartnerId: snapshot.currentPartnerId ?? previousPartner
      })
    };
    if (previous.user && (previous.user.user_id !== normalizedUser?.user_id || previous.accessToken !== nextSnapshot.accessToken
      || previous.currentPartnerId !== nextSnapshot.currentPartnerId
      || JSON.stringify(previous.user.permissions) !== JSON.stringify(normalizedUser?.permissions)
      || JSON.stringify(previous.user.partner_memberships) !== JSON.stringify(normalizedUser?.partner_memberships))) {
      abortContextReads();
      resetWorkspace();
    }
    storeSession(nextSnapshot);
    set(nextSnapshot);
  },

  setCurrentPartnerId(partnerId) {
    const { user, accessToken, currentPartnerId } = get();
    const nextSnapshot = {
      accessToken,
      user,
      currentPartnerId: normalizeCurrentPartnerId({
        accessToken,
        user,
        currentPartnerId: partnerId
      })
    };
    if (user) writePreference(partnerPreferenceKey(user), String(nextSnapshot.currentPartnerId ?? 'all'));
    if (nextSnapshot.currentPartnerId === currentPartnerId) return;
    abortContextReads();
    resetWorkspace();
    storeSession(nextSnapshot);
    set({ currentPartnerId: nextSnapshot.currentPartnerId });
  },

  setValidating(validating) {
    set({ validating });
  },

  logout() {
    abortContextReads();
    resetWorkspace();
    storeSession({});
    set({ accessToken: undefined, user: undefined, currentPartnerId: undefined, validating: false });
  },

  hasPermission(permission) {
    const { user, currentPartnerId } = get();
    if (!user) return false;
    if (hasAdminRole(user)) return true;
    const membershipGrants = activeMembershipsOf(user).filter(m => m.permissions.includes(permission));
    if (currentPartnerId !== undefined
      && /^(partner_|cameras\.(view|create|update|delete)|zones\.(view|create|update|delete)|analytics\.(view|feedback\.create))/.test(permission)
      && membershipGrants.length) {
      // The API includes grants from all memberships in its effective permission list.
      return membershipGrants.some(membership => membership.partner_id === currentPartnerId);
    }
    return user.permissions.includes(permission) || membershipGrants.length > 0;
  },

  isAdmin() {
    return hasAdminRole(get().user);
  }
}));
