import { searchId } from '@/searchId';
import { useEffect, useMemo, useRef, useState } from 'react';
import { hasPartnerMemberGrant, useSessionStore } from '@/auth/sessionStore';
import { confirmPendingChanges, setConfirmedHash, usePendingChanges } from '@/router/pendingChanges';
import { routeHref, routeQuery } from '@/router/routes';
import { UiIcon } from '@/components/UiIcon';
import { api, type UserProfileResponse, type PartnerMemberResponse, type PartnerResponse } from '@/api/client';
import { Button, Field, Input, Select, StatusPill } from '@/components/UiKit';
import { BulkActionBar } from '@/components/BulkActionBar';
import { AdminRegistry, readRegistry, useRegistryPreference } from '@/components/AdminRegistry';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { validateOptionalPhone } from '@/utils/phone';
import { formatAccessScope, formatGlobalRole, formatPartnerRole } from '@/utils/accessLabels';
import type { AccessScope, PartnerMembership } from '@/types';

type AdminUser = {
  user_id: number;
  email: string;
  full_name: string | null;
  phone: string | null;
  global_role: string;
  is_active: boolean;
  is_email_verified: boolean;
  created_at?: string;
  updated_at?: string;
};

type UserEditorState = {
  email: string;
  fullName: string;
  phone: string;
  globalRole: string;
  isActive: boolean;
};

type CreateUserState = {
  email: string;
  password: string;
  fullName: string;
  phone: string;
  globalRole: string;
};

type AddPartnerState = {
  partnerId: string;
  userRole: string;
  readScope: AccessScope | string;
  writeScope: AccessScope | string;
  deleteScope: AccessScope | string;
};

type PartnerOption = Pick<PartnerResponse, 'partner_id' | 'legal_name'>;

function mapUser(input: UserProfileResponse): AdminUser {
  return {
    user_id: input.user_id,
    email: input.email,
    full_name: input.full_name,
    phone: input.phone ?? null,
    global_role: input.global_role ?? input.global_roles?.[0] ?? 'user',
    is_active: input.is_active !== false,
    is_email_verified: input.is_email_verified !== false,
    created_at: input.created_at,
    updated_at: input.updated_at
  };
}

function userToEditor(user: AdminUser): UserEditorState {
  return {
    email: user.email,
    fullName: user.full_name ?? '',
    phone: user.phone ?? '',
    globalRole: user.global_role,
    isActive: user.is_active
  };
}

function normalizeEditor(editor: UserEditorState) {
  return {
    email: editor.email.trim(),
    fullName: editor.fullName.trim(),
    phone: editor.phone.trim(),
    globalRole: editor.globalRole,
    isActive: editor.isActive
  };
}

function formatDate(dateStr?: string) {
  if (!dateStr) return '—';
  try {
    return new Date(dateStr).toLocaleString('ru-RU');
  } catch {
    return dateStr;
  }
}

const scopeOptions: Array<AccessScope | string> = ['none', 'own', 'assigned', 'own_or_assigned', 'partner_all', 'global_all'];
const memberRoleOptions = ['partner_owner', 'partner_admin', 'partner_manager', 'partner_analyst', 'partner_viewer', 'partner_parking_viewer'];
const emptyCreateUserForm: CreateUserState = {
  email: '',
  password: '',
  fullName: '',
  phone: '',
  globalRole: 'user'
};

export default function UsersAdminPage() {
  const route = routeQuery();
  const requestedId = Number(route.get('userId')) || undefined;
  const createMode = route.get('create') === '1';
  const registryMode = !createMode && !requestedId;
  const sessionUser = useSessionStore(state => state.user);
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const isAdmin = useSessionStore(state => state.isAdmin());
  const [userScope, setUserScope] = useRegistryPreference<string>('users', 'scope', currentPartnerId === undefined ? 'all' : 'organization');
  const organizationOnly = !isAdmin || userScope === 'organization';
  const canManageUsers = useSessionStore(state => state.hasPermission('admin.users.manage'));
  const canViewPartnerMembers = isAdmin || hasPartnerMemberGrant(sessionUser, currentPartnerId, 'partner_members.view');
  const canInvitePartnerMembers = isAdmin;
  const canViewPartners = useSessionStore(state => state.hasPermission('admin.partners.view'));
  const notifySuccess = useFeedbackStore(state => state.success);
  const confirmAction = useFeedbackStore(state => state.confirm);
  const [query, setQuery] = useRegistryPreference<string>('users', 'search', '');
  const [roleFilter, setRoleFilter] = useRegistryPreference<string>('users', 'role', 'all');
  const [statusFilter, setStatusFilter] = useRegistryPreference<string>('users', 'status', 'all');
  const [loading, setLoading] = useState(false);
  const listRead = useRef<AbortController>();
  useEffect(() => () => listRead.current?.abort(), []);
  const [error, setError] = useState<string | undefined>();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<number | undefined>(requestedId);
  const [selectedUser, setSelectedUser] = useState<AdminUser | undefined>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | undefined>();
  const [editor, setEditor] = useState<UserEditorState | null>(null);
  const [saveLoading, setSaveLoading] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>();
  const [showCreateUser, setShowCreateUser] = useState(createMode);
  const [createUserForm, setCreateUserForm] = useState<CreateUserState>(emptyCreateUserForm);
  const [createUserLoading, setCreateUserLoading] = useState(false);
  const [createUserError, setCreateUserError] = useState<string | undefined>();
  const [bulkLoading, setBulkLoading] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState<Set<number>>(() => new Set());
  const [membershipsByUserId, setMembershipsByUserId] = useState<Record<number, PartnerMembership[]>>({});
  const [partnerDirectory, setPartnerDirectory] = useState<PartnerOption[]>([]);
  const membershipRead = useRef<AbortController>();
  useEffect(() => () => membershipRead.current?.abort(), []);
  const partnerOptions = partnerDirectory.filter(partner =>
    (currentPartnerId === undefined || partner.partner_id === currentPartnerId)
    && hasPartnerMemberGrant(sessionUser, partner.partner_id, 'partner_members.invite'));
  const [membershipsLoading, setMembershipsLoading] = useState(false);
  const [membershipsError, setMembershipsError] = useState<string | undefined>();
  const [addPartnerForm, setAddPartnerForm] = useState<AddPartnerState>({
    partnerId: '',
    userRole: 'partner_viewer',
    readScope: 'own',
    writeScope: 'own',
    deleteScope: 'own'
  });
  const [addPartnerLoading, setAddPartnerLoading] = useState(false);
  const [addPartnerError, setAddPartnerError] = useState<string | undefined>();

  const filteredUsers = useMemo(() => {
    const id = searchId(query);
    return users.filter(user => {
      const matchesQuery = id !== undefined ? user.user_id === id : !query.trim()
        || user.email.toLowerCase().includes(query.toLowerCase())
        || (user.full_name ?? '').toLowerCase().includes(query.toLowerCase());
      const matchesRole = roleFilter === 'all' || user.global_role === roleFilter;
      const matchesStatus = statusFilter === 'all'
        || (statusFilter === 'active' ? user.is_active : !user.is_active);
      const inOrganization = !organizationOnly || currentPartnerId === undefined || !canViewPartnerMembers
        || (membershipsByUserId[user.user_id] ?? []).some(membership => membership.partner_id === currentPartnerId);
      return matchesQuery && matchesRole && matchesStatus && inOrganization;
    });
  }, [users, query, roleFilter, statusFilter, organizationOnly, currentPartnerId, canViewPartnerMembers, membershipsByUserId]);
  const filteredUserIds = useMemo(
    () => filteredUsers.map(user => user.user_id),
    [filteredUsers]
  );

  const selectedMemberships = selectedUser ? membershipsByUserId[selectedUser.user_id] ?? [] : [];
  const partnerNameById = useMemo(
    () => new Map(partnerOptions.map(partner => [partner.partner_id, partner.legal_name])),
    [partnerOptions]
  );
  const hasEditorChanges = useMemo(() => {
    if (!selectedUser || !editor) return false;
    return JSON.stringify(normalizeEditor(editor)) !== JSON.stringify(normalizeEditor(userToEditor(selectedUser)));
  }, [selectedUser, editor]);
  usePendingChanges(hasEditorChanges || (createMode && !createUserLoading && JSON.stringify(createUserForm) !== JSON.stringify(emptyCreateUserForm)));

  async function loadUsers() {
    listRead.current?.abort();
    const controller = new AbortController();
    listRead.current = controller;
    setLoading(true);
    setError(undefined);
    try {
      const records = await readRegistry(offset => api.users.list({ top: 100, offset }, controller.signal));
      if (controller.signal.aborted) return;
      const mapped = records.map(mapUser);
      setUsers(mapped);
      if (requestedId) setSelectedUserId(requestedId);
    } catch (err: any) {
      if (!controller.signal.aborted) setError(String(err?.message || err));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  async function loadMemberships() {
    if (useSessionStore.getState().currentPartnerId !== currentPartnerId) return;
    membershipRead.current?.abort();
    const controller = new AbortController();
    membershipRead.current = controller;
    const inScope = (partner: PartnerOption) => (currentPartnerId === undefined || partner.partner_id === currentPartnerId)
      && hasPartnerMemberGrant(sessionUser, partner.partner_id, 'partner_members.view');
    const fallback: PartnerOption[] = currentPartnerId === undefined ? [] :
      [{ partner_id: currentPartnerId, legal_name: `Организация #${currentPartnerId}` }].filter(inScope);
    setMembershipsLoading(true);
    setMembershipsError(undefined);
    try {
      const partnerItems: PartnerOption[] = canViewPartners
        ? await readRegistry(offset => api.partners.list({ top: 100, offset }, controller.signal))
        : fallback;
      if (controller.signal.aborted) return;
      setPartnerDirectory(partnerItems);

      const responses = await Promise.all(
        partnerItems.filter(inScope).map(async partner => {
          try {
            const items = await readRegistry(offset => api.partners.listMembers(partner.partner_id, { top: 100, offset }, controller.signal));
            return { partnerId: partner.partner_id, items };
          } catch {
            return { partnerId: partner.partner_id, items: [] as PartnerMemberResponse[] };
          }
        })
      );
      if (controller.signal.aborted) return;

      const nextMemberships: Record<number, PartnerMembership[]> = {};
      for (const response of responses) {
        for (const member of response.items) {
          const mapped: PartnerMembership = {
            partner_id: response.partnerId,
            user_id: member.user_id,
            role: member.user_role,
            permissions: [],
            read_scope: member.read_scope,
            write_scope: member.write_scope,
            delete_scope: member.delete_scope,
            created_at: member.created_at
          };
          nextMemberships[member.user_id] = [...(nextMemberships[member.user_id] ?? []), mapped];
        }
      }

      setMembershipsByUserId(nextMemberships);
    } catch (err: any) {
      if (controller.signal.aborted) return;
      setMembershipsError(String(err?.message || err));
      setPartnerDirectory([]);
    } finally {
      if (!controller.signal.aborted) setMembershipsLoading(false);
    }
  }

  useEffect(() => {
    if (registryMode) loadUsers();
  }, []);

  useEffect(() => {
    if (!createMode) loadMemberships();
  }, [canViewPartners, currentPartnerId, sessionUser]);

  useEffect(() => {
    if (!registryMode) return;
    if (!filteredUsers.length) {
      setSelectedUserId(undefined);
      return;
    }
  }, [filteredUsers, selectedUserId]);

  useEffect(() => {
    setSelectedUserIds(prev => {
      const visible = new Set(filteredUserIds);
      const next = new Set([...prev].filter(id => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [filteredUserIds]);

  useEffect(() => {
    let cancelled = false;

    async function loadUserDetail() {
      if (!selectedUserId) {
        setSelectedUser(undefined);
        setEditor(null);
        return;
      }

      setDetailLoading(true);
      setDetailError(undefined);
      try {
        const detail = await api.users.get(selectedUserId);
        if (cancelled) return;
        const mapped = mapUser(detail);
        setSelectedUser(mapped);
        setEditor(userToEditor(mapped));
        setUsers(prev => prev.map(user => user.user_id === mapped.user_id ? mapped : user));
      } catch (err: any) {
        if (!cancelled) {
          setDetailError(String(err?.message || err));
        }
      } finally {
        if (!cancelled) {
          setDetailLoading(false);
        }
      }
    }

    loadUserDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedUserId]);

  async function onSaveUser() {
    if (saveLoading || !canManageUsers) return;
    if (!selectedUser || !editor) return;

    const email = editor.email.trim();
    const fullName = editor.fullName.trim();
    const phone = editor.phone.trim();

    if (!email) {
      setSaveError('Email обязателен.');
      return;
    }

    if (!fullName) {
      setSaveError('Имя пользователя обязательно.');
      return;
    }

    const phoneError = validateOptionalPhone(phone);
    if (phoneError) {
      setSaveError(phoneError);
      return;
    }

    if (editor.globalRole !== selectedUser.global_role && isAdmin && selectedUser.user_id !== sessionUser?.user_id &&
      !await confirmAction({ title: 'Изменить глобальную роль?', message: `Новая роль: ${formatGlobalRole(editor.globalRole)}.`, confirmLabel: 'Изменить', cancelLabel: 'Отмена' })) return;
    setSaveLoading(true);
    setSaveError(undefined);
    try {
      const updated = await api.users.update(selectedUser.user_id, {
        email,
        full_name: fullName,
        phone: phone || null,
        ...(isAdmin && selectedUser.user_id !== sessionUser?.user_id ? { global_role: editor.globalRole } : {}),
        is_active: editor.isActive
      });
      const mapped = mapUser(updated);
      setSelectedUser(mapped);
      setEditor(userToEditor(mapped));
      setUsers(prev => prev.map(user => user.user_id === mapped.user_id ? mapped : user));
      notifySuccess('Пользователь сохранён.');
    } catch (err: any) {
      setSaveError(String(err?.message || err));
    } finally {
      setSaveLoading(false);
    }
  }

  async function onDeleteUser() {
    if (saveLoading || !canManageUsers) return;
    if (!selectedUser) return;

    const confirmed = await confirmAction({
      title: 'Удалить пользователя?',
      message: `Пользователь ${selectedUser.email} будет удалён без возможности восстановления.`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    });

    if (!confirmed) return;

    try {
      await api.users.remove(selectedUser.user_id);
      notifySuccess('Пользователь удалён.');
      setConfirmedHash(routeHref('users'));
    } catch (err: any) {
      setSaveError(String(err?.message || err));
    }
  }

  function toggleSelectedUser(userId: number, checked: boolean) {
    setSelectedUserIds(prev => {
      const next = new Set(prev);
      if (checked) {
        next.add(userId);
      } else {
        next.delete(userId);
      }
      return next;
    });
  }

  async function onBulkSetUsersActive(isActive: boolean) {
    if (bulkLoading) return;
    if (!selectedUserIds.size || !canManageUsers) return;

    setBulkLoading(true);
    setError(undefined);
    try {
      const ids = [...selectedUserIds];
      const results = await Promise.allSettled(
        ids.map(userId => api.users.update(userId, { is_active: isActive }))
      );
      const updated = results.flatMap(result => result.status === 'fulfilled' ? [mapUser(result.value)] : []);
      const failed = ids.filter((_, index) => results[index].status === 'rejected');

      setUsers(prev => prev.map(user => updated.find(item => item.user_id === user.user_id) ?? user));
      if (selectedUser && selectedUserIds.has(selectedUser.user_id)) {
        const nextSelected = updated.find(user => user.user_id === selectedUser.user_id);
        if (nextSelected) {
          setSelectedUser(nextSelected);
          setEditor(previous => previous ? { ...previous, isActive: nextSelected.is_active } : previous);
        }
      }
      setSelectedUserIds(new Set(failed));
      if (failed.length) setError(`Не удалось обновить записи: ${failed.join(', ')}.`);
      if (updated.length && !failed.length) notifySuccess(`Пользователи ${isActive ? 'активированы' : 'деактивированы'}.`);
    } catch (err: any) {
      setError(`Ошибка массового обновления пользователей: ${String(err?.message || err)}`);
    } finally {
      setBulkLoading(false);
    }
  }

  async function onBulkSetRole(role: 'admin' | 'user') {
    if (!isAdmin || bulkLoading) return;
    const ids = [...selectedUserIds].filter(id => id !== sessionUser?.user_id);
    if (!ids.length) return;
    if (!await confirmAction({ title: role === 'admin' ? 'Назначить администраторами?' : 'Снять глобальные права администратора?',
      message: `Будет изменена глобальная роль ${ids.length} выбранных пользователей.`, confirmLabel: 'Изменить роль', cancelLabel: 'Отмена' })) return;
    setBulkLoading(true); setError(undefined);
    try {
      const results = await Promise.allSettled(ids.map(id => api.users.update(id, { global_role: role })));
      const updates = new Map(results.flatMap(result => result.status === 'fulfilled' ? [[result.value.user_id, mapUser(result.value)] as const] : []));
      setUsers(previous => previous.map(user => updates.get(user.user_id) ?? user));
      const failed = ids.filter((_, index) => results[index].status === 'rejected');
      setSelectedUserIds(new Set(failed));
      if (failed.length) setError(`Не удалось изменить роль: ${failed.join(', ')}.`);
      if (updates.size) notifySuccess(`Изменено пользователей: ${updates.size}.`);
    } finally { setBulkLoading(false); }
  }

  async function onBulkDeleteUsers() {
    if (bulkLoading) return;
    if (!selectedUserIds.size || !canManageUsers) return;

    const confirmed = await confirmAction({
      title: 'Удалить выбранных пользователей?',
      message: `Будет удалено пользователей: ${selectedUserIds.size}. Это действие нельзя отменить.`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    });
    if (!confirmed) return;

    setBulkLoading(true);
    setError(undefined);
    try {
      const requested = [...selectedUserIds];
      const results = await Promise.allSettled(requested.map(id => api.users.remove(id)));
      const ids = new Set(requested.filter((_, index) => results[index].status === 'fulfilled'));
      const failed = requested.filter(id => !ids.has(id));
      setUsers(prev => prev.filter(user => !ids.has(user.user_id)));
      setSelectedUserIds(new Set(failed));
      if (failed.length) setError(`Не удалось удалить записи: ${failed.join(', ')}.`);
      if (ids.size && !failed.length) notifySuccess('Выбранные пользователи удалены.');
    } catch (err: any) {
      setError(`Ошибка массового удаления пользователей: ${String(err?.message || err)}`);
    } finally {
      setBulkLoading(false);
    }
  }

  async function onCreateUser(e: React.FormEvent) {
    if (createUserLoading || !canManageUsers) return;
    e.preventDefault();

    const email = createUserForm.email.trim();
    const password = createUserForm.password;
    const fullName = createUserForm.fullName.trim();
    const phone = createUserForm.phone.trim();

    if (!email) {
      setCreateUserError('Email обязателен.');
      return;
    }
    if (password.length < 6) {
      setCreateUserError('В пароле должно быть не менее 6 символов.');
      return;
    }

    const phoneError = validateOptionalPhone(phone);
    if (phoneError) {
      setCreateUserError(phoneError);
      return;
    }

    setCreateUserLoading(true);
    setCreateUserError(undefined);
    try {
      const created = mapUser(await api.users.create({
        email,
        password,
        full_name: fullName || null,
        phone: phone || null,
        global_role: isAdmin ? createUserForm.globalRole : 'user'
      }));
      notifySuccess('Пользователь создан.');
      setCreateUserForm(emptyCreateUserForm);
      setShowCreateUser(false);
      setUsers(prev => [created, ...prev.filter(user => user.user_id !== created.user_id)]);
      setSelectedUserId(created.user_id);
      setConfirmedHash(routeHref('users', { userId: String(created.user_id) }));
    } catch (err: any) {
      setCreateUserError(String(err?.message || err));
    } finally {
      setCreateUserLoading(false);
    }
  }

  async function onAddUserToPartner() {
    if (addPartnerLoading || !canInvitePartnerMembers) return;
    if (!selectedUser) return;

    const partnerId = parseInt(addPartnerForm.partnerId, 10);
    if (!partnerOptions.some(partner => partner.partner_id === partnerId)) {
      setAddPartnerError('Выберите организацию.');
      return;
    }

    setAddPartnerLoading(true);
    setAddPartnerError(undefined);
    try {
      await api.partners.inviteMember(partnerId, {
        user_id: selectedUser.user_id,
        user_role: addPartnerForm.userRole,
        read_scope: addPartnerForm.readScope,
        write_scope: addPartnerForm.writeScope,
        delete_scope: addPartnerForm.deleteScope
      });
      notifySuccess('Пользователь добавлен в организацию.');
      setAddPartnerForm({
        partnerId: '',
        userRole: 'partner_viewer',
        readScope: 'own',
        writeScope: 'own',
        deleteScope: 'own'
      });
      await loadMemberships();
    } catch (err: any) {
      setAddPartnerError(String(err?.message || err));
    } finally {
      setAddPartnerLoading(false);
    }
  }

  const totalMemberships = useMemo(
    () => Object.values(membershipsByUserId).reduce((sum, memberships) => sum + memberships.length, 0),
    [membershipsByUserId]
  );

  return (
    <section className="page-stack">
      <div className="page-heading">
        <div>
          <h1>{createMode ? 'Новый пользователь' : requestedId ? 'Профиль пользователя' : 'Пользователи'}</h1>
          {registryMode && <p>Учётные записи, роли и доступ к организациям</p>}
          {!registryMode && <a href={routeHref('users')}>← К пользователям</a>}
        </div>
        {registryMode && canManageUsers && <Button onClick={() => { window.location.hash = routeHref('users', { create: '1' }); }}><UiIcon name="plus" /> Новый пользователь</Button>}
      </div>

      {registryMode && <>
      <nav className="analytics-section-tabs" aria-label="Каталог пользователей">
        {isAdmin && <Button variant={userScope === 'all' ? 'primary' : 'ghost'} aria-pressed={userScope === 'all'} onClick={() => setUserScope('all')}>Все пользователи</Button>}
        {currentPartnerId !== undefined && <Button variant={organizationOnly ? 'primary' : 'ghost'} aria-pressed={organizationOnly} onClick={() => setUserScope('organization')}>Сотрудники организации</Button>}
      </nav>
      <div className="metric-grid">
        <div className="metric-card">
          <div className="metric-label">Пользователей</div>
          <div className="metric-value">{users.length}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Активных</div>
          <div className="metric-value">{users.filter(user => user.is_active).length}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Ролей</div>
          <div className="metric-value">{new Set(users.map(user => user.global_role)).size}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Доступы к организациям</div>
          <div className="metric-value">{totalMemberships}</div>
        </div>
      </div>

      <div className="filter-bar">
        <Field label="Поиск">
          <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Email, имя или ID" />
        </Field>
        <Field label="Глобальная роль">
          <Select value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
            <option value="all">Все</option>
            <option value="admin">Администраторы</option>
            <option value="user">Пользователи</option>
          </Select>
        </Field>
        <Field label="Статус">
          <Select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="all">Все</option>
            <option value="active">Активные</option>
            <option value="inactive">Неактивные</option>
          </Select>
        </Field>
      </div>

      {selectedUserIds.size > 0 && <BulkActionBar
        selectedCount={selectedUserIds.size}
        totalCount={filteredUsers.length}
        busy={bulkLoading}
        canMutate={canManageUsers}
        onActivate={() => onBulkSetUsersActive(true)}
        onDeactivate={() => onBulkSetUsersActive(false)}
        onDelete={onBulkDeleteUsers}
      />}
      {isAdmin && selectedUserIds.size > 0 && <div className="analytics-review-controls">
        <Button variant="outline" disabled={bulkLoading || ![...selectedUserIds].some(id => id !== sessionUser?.user_id)} onClick={() => void onBulkSetRole('admin')}>Назначить администраторами</Button>
        <Button variant="outline" disabled={bulkLoading || ![...selectedUserIds].some(id => id !== sessionUser?.user_id)} onClick={() => void onBulkSetRole('user')}>Снять глобальную админку</Button>
      </div>}

      {error && <div className="notice error" role="alert">{error}</div>}
      {membershipsError && <div className="notice warning" role="status">{membershipsError}</div>}
      {!canManageUsers && (
        <div className="notice warning">Создание пользователей доступно только с правом admin.users.manage.</div>
      )}
      </>}
      {createMode && !canManageUsers && <p className="notice warning">Недостаточно прав для создания пользователя.</p>}

      {showCreateUser && canManageUsers && (
        <div className="section-panel profile-form-panel">
          <h2>Новый пользователь</h2>
          <form className="profile-form-grid" onSubmit={onCreateUser}>
            <Field label="Email" htmlFor="create-user-email" error={createUserError && !createUserForm.email.trim() ? 'Укажите email.' : undefined}>
              <Input id="create-user-email"
                type="email"
                value={createUserForm.email}
                onChange={e => {
                  setCreateUserError(undefined);
                  setCreateUserForm(prev => ({ ...prev, email: e.target.value }));
                }}
                placeholder="user@example.com"
                required
              />
            </Field>
            <Field label="Пароль" htmlFor="create-user-password" error={createUserError && createUserForm.password.length < 6 ? 'Минимум 6 символов.' : undefined}>
              <Input id="create-user-password"
                type="password"
                value={createUserForm.password}
                onChange={e => {
                  setCreateUserError(undefined);
                  setCreateUserForm(prev => ({ ...prev, password: e.target.value }));
                }}
                placeholder="Минимум 6 символов"
                minLength={6}
                required
              />
            </Field>
            <Field label="Полное имя">
              <Input
                value={createUserForm.fullName}
                onChange={e => {
                  setCreateUserError(undefined);
                  setCreateUserForm(prev => ({ ...prev, fullName: e.target.value }));
                }}
                placeholder="Имя сотрудника"
              />
            </Field>
            <Field label="Телефон" htmlFor="create-user-phone" error={createUserError ? validateOptionalPhone(createUserForm.phone) || undefined : undefined}>
              <Input id="create-user-phone"
                value={createUserForm.phone}
                onChange={e => {
                  setCreateUserError(undefined);
                  setCreateUserForm(prev => ({ ...prev, phone: e.target.value }));
                }}
                placeholder="+79991234567"
              />
            </Field>
            <Field label="Глобальная роль">
              <Select disabled={!isAdmin}
                value={createUserForm.globalRole}
                onChange={e => {
                  setCreateUserError(undefined);
                  setCreateUserForm(prev => ({ ...prev, globalRole: e.target.value }));
                }}
              >
                <option value="user">Пользователь</option>
                <option value="admin">Администратор</option>
              </Select>
            </Field>
            <div className="row create-user-actions">
              <Button
                type="button"
                variant="ghost"
                onClick={async () => {
                  if (await confirmPendingChanges()) setConfirmedHash(routeHref('users'));
                }}
                disabled={createUserLoading}
              >
                Отмена
              </Button>
              <Button type="submit" disabled={createUserLoading}>
                {createUserLoading ? 'Создание...' : 'Создать пользователя'}
              </Button>
            </div>
          </form>
          {createUserError && <div className="notice error" role="alert">{createUserError}</div>}
        </div>
      )}

      {!createMode && <div className="page-stack">
        {registryMode && <AdminRegistry<AdminUser> registry="users" label="Пользователи" rows={filteredUsers} identify={row => row.user_id}
          active={selectedUserId} open={id => { window.location.hash = routeHref('users', { userId: String(id) }); }} loading={loading || (organizationOnly && currentPartnerId !== undefined && membershipsLoading)} busy={bulkLoading}
          filterKey={JSON.stringify([query, roleFilter, statusFilter, organizationOnly, currentPartnerId])}
          selection={canManageUsers ? {
            ids: selectedUserIds, onToggle: toggleSelectedUser,
            onSelectAll: checked => setSelectedUserIds(checked ? new Set(filteredUserIds) : new Set())
          } : undefined}
          empty={error ? 'Реестр недоступен.' : users.length ? 'По выбранным условиям ничего не найдено.' : 'Пользователей пока нет.'}
          columns={[
            { key: 'name', label: 'Имя', value: user => user.full_name || user.email, sort: user => user.full_name || user.email },
            { key: 'id', label: 'ID', value: row => '#' + row.user_id, sort: row => row.user_id },
            { key: 'email', label: 'Email', value: user => user.email, sort: user => user.email },
            { key: 'role', label: 'Глобальная роль', value: user => formatGlobalRole(user.global_role), sort: user => formatGlobalRole(user.global_role) },
            { key: 'organizations', label: 'Организации', value: user => (membershipsByUserId[user.user_id] ?? []).map(item =>
              partnerNameById.get(item.partner_id) ?? `Организация #${item.partner_id}`).join(', ') || '—' },
            { key: 'created', label: 'Создан', value: user => formatDate(user.created_at), sort: user => user.created_at ?? '' },
            { key: 'status', label: 'Состояние', value: row => <StatusPill tone={row.is_active ? 'success' : 'neutral'}>
              {row.is_active ? 'Активный' : 'Отключён'}</StatusPill>, sort: row => Number(row.is_active) },
            { key: 'profile', label: 'Профиль', value: row => <a href={routeHref('users', { userId: String(row.user_id) })} aria-label={`Открыть профиль ${row.full_name || row.email}`} title="Открыть профиль"><UiIcon name="chevron-right" /></a> }
          ]} />}

        {!registryMode && <div className="section-panel contract-detail-panel">
          {detailLoading && <div className="empty-state" role="status">Загрузка пользователя...</div>}
          {!detailLoading && detailError && <div className="notice error" role="alert">{detailError}</div>}
          {!detailLoading && !detailError && selectedUser && editor && (
            <>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <h2 style={{ margin: 0 }}>{selectedUser.full_name || selectedUser.email}</h2>
                  <div className="small">Пользователь #{selectedUser.user_id}</div>
                </div>
                <span className={`status-pill ${selectedUser.is_active ? 'active' : 'paused'}`}>
                  {selectedUser.is_active ? 'Активен' : 'Неактивен'}
                </span>
              </div>

              <div className="details-grid contract-detail-grid">
                <div className="detail-card">
                  <div className="metric-label">Создан</div>
                  <div className="detail-value">{formatDate(selectedUser.created_at)}</div>
                </div>
                <div className="detail-card">
                  <div className="metric-label">Обновлён</div>
                  <div className="detail-value">{formatDate(selectedUser.updated_at)}</div>
                </div>
                <div className="detail-card">
                  <div className="metric-label">Email подтверждён</div>
                  <div className="detail-value">{selectedUser.is_email_verified ? 'Да' : 'Нет'}</div>
                </div>
                <div className="detail-card">
                  <div className="metric-label">Доступы к организациям</div>
                  <div className="detail-value">{selectedMemberships.length}</div>
                </div>
              </div>

              <div className="profile-form-grid">
                <Field label="Email" htmlFor="edit-user-email" error={saveError && !editor.email.trim() ? 'Укажите email.' : undefined}>
                  <Input id="edit-user-email"
                    disabled={!canManageUsers}
                    value={editor.email}
                    onChange={e => {
                      setSaveError(undefined);
                      setEditor(prev => prev ? ({ ...prev, email: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Полное имя" htmlFor="edit-user-name" error={saveError && !editor.fullName.trim() ? 'Укажите имя.' : undefined}>
                  <Input id="edit-user-name"
                    disabled={!canManageUsers}
                    value={editor.fullName}
                    onChange={e => {
                      setSaveError(undefined);
                      setEditor(prev => prev ? ({ ...prev, fullName: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Телефон" htmlFor="edit-user-phone" error={saveError ? validateOptionalPhone(editor.phone) || undefined : undefined}>
                  <Input id="edit-user-phone"
                    disabled={!canManageUsers}
                    value={editor.phone}
                    onChange={e => {
                      setSaveError(undefined);
                      setEditor(prev => prev ? ({ ...prev, phone: e.target.value }) : prev);
                    }}
                    placeholder="+79991234567"
                  />
                </Field>
                <Field label="Глобальная роль">
                  <Select
                    disabled={!canManageUsers || !isAdmin || selectedUser.user_id === sessionUser?.user_id}
                    value={editor.globalRole}
                    onChange={e => {
                      setSaveError(undefined);
                      setEditor(prev => prev ? ({ ...prev, globalRole: e.target.value }) : prev);
                    }}
                  >
                    <option value="user">Пользователь</option>
                    <option value="admin">Администратор</option>
                  </Select>
                </Field>
                <Field label="Статус">
                  <label className="zone-flag-toggle">
                    <input
                      disabled={!canManageUsers}
                      type="checkbox"
                      checked={editor.isActive}
                      onChange={e => {
                        setSaveError(undefined);
                        setEditor(prev => prev ? ({ ...prev, isActive: e.target.checked }) : prev);
                      }}
                    />
                    <span className="small">Учётная запись активна</span>
                  </label>
                </Field>
              </div>

              {saveError && <div className="notice error" role="alert">{saveError}</div>}

              <div className="contract-memberships">
                <h3 id="user-memberships-title">Доступы к организациям</h3>
                {!canViewPartnerMembers && (
                  <div className="notice warning">Недостаточно прав для просмотра доступов к организациям.</div>
                )}
                {membershipsLoading && <div className="empty-state" role="status">Загрузка доступов...</div>}
                {!membershipsLoading && canViewPartnerMembers && (
                  selectedMemberships.length ? <div className="table-scroll" role="region" tabIndex={0} aria-labelledby="user-memberships-title">
                    <table className="accessible-data-table memberships-contract" aria-labelledby="user-memberships-title">
                      <thead><tr>
                        {['Организация', 'Роль', 'Чтение', 'Изменение', 'Удаление'].map(label => <th key={label} scope="col">{label}</th>)}
                      </tr></thead>
                      <tbody>
                      {selectedMemberships.map((membership, index) => (
                        <tr key={`${membership.partner_id}-${membership.role}-${index}`}>
                          <th scope="row">{partnerNameById.get(membership.partner_id) ?? `Организация #${membership.partner_id}`}</th>
                          <td>{formatPartnerRole(membership.role)}</td>
                          <td>{formatAccessScope(membership.read_scope)}</td>
                          <td>{formatAccessScope(membership.write_scope)}</td>
                          <td>{formatAccessScope(membership.delete_scope)}</td>
                        </tr>
                      ))}
                      </tbody>
                    </table>
                  </div> : <div className="empty-state" role="status">У пользователя пока нет доступов к организациям.</div>
                )}

                {canInvitePartnerMembers && partnerOptions.length > 0 && (
                  <div className="partner-attach-panel">
                    <h3>Добавить в организацию</h3>
                    <div className="profile-form-grid">
                      <Field label="Организация">
                        <Select
                          value={partnerOptions.some(partner => String(partner.partner_id) === addPartnerForm.partnerId) ? addPartnerForm.partnerId : ''}
                          onChange={e => {
                            setAddPartnerError(undefined);
                            setAddPartnerForm(prev => ({ ...prev, partnerId: e.target.value }));
                          }}
                        >
                          <option value="">Выберите организацию</option>
                          {partnerOptions.map(partner => (
                            <option key={partner.partner_id} value={partner.partner_id}>
                              {partner.legal_name} · #{partner.partner_id}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Роль в организации">
                        <Select
                          value={addPartnerForm.userRole}
                          onChange={e => {
                            setAddPartnerError(undefined);
                            setAddPartnerForm(prev => ({ ...prev, userRole: e.target.value }));
                          }}
                        >
                          {memberRoleOptions.map(role => <option key={role} value={role}>{formatPartnerRole(role)}</option>)}
                        </Select>
                      </Field>
                      <Field label="Доступ на чтение">
                        <Select
                          value={addPartnerForm.readScope}
                          onChange={e => setAddPartnerForm(prev => ({ ...prev, readScope: e.target.value }))}
                        >
                          {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                        </Select>
                      </Field>
                      <Field label="Доступ на изменение">
                        <Select
                          value={addPartnerForm.writeScope}
                          onChange={e => setAddPartnerForm(prev => ({ ...prev, writeScope: e.target.value }))}
                        >
                          {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                        </Select>
                      </Field>
                      <Field label="Доступ на удаление">
                        <Select
                          value={addPartnerForm.deleteScope}
                          onChange={e => setAddPartnerForm(prev => ({ ...prev, deleteScope: e.target.value }))}
                        >
                          {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                        </Select>
                      </Field>
                    </div>
                    {addPartnerError && <div className="notice error" role="alert">{addPartnerError}</div>}
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <Button
                        onClick={onAddUserToPartner}
                        disabled={addPartnerLoading || !partnerOptions.some(partner => String(partner.partner_id) === addPartnerForm.partnerId) || membershipsLoading}
                      >
                        {addPartnerLoading ? 'Добавление...' : 'Добавить в организацию'}
                      </Button>
                    </div>
                  </div>
                )}
                {canInvitePartnerMembers && partnerOptions.length === 0 && (
                  <div className="notice warning">Нет доступных организаций для добавления пользователя.</div>
                )}
              </div>

              <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setSaveError(undefined);
                    setEditor(userToEditor(selectedUser));
                  }}
                  disabled={saveLoading || !hasEditorChanges || !canManageUsers}
                >
                  Сбросить
                </Button>
                <Button onClick={onSaveUser} disabled={saveLoading || !hasEditorChanges || !canManageUsers}>
                  {saveLoading ? 'Сохранение...' : 'Сохранить пользователя'}
                </Button>
                <Button variant="danger" onClick={onDeleteUser} disabled={saveLoading || !canManageUsers || selectedUser.user_id === sessionUser?.user_id}>
                  Удалить
                </Button>
              </div>
            </>
          )}
          {!detailLoading && !detailError && !selectedUser && (
            <div className="empty-state">Выберите пользователя из списка, чтобы открыть карточку.</div>
          )}
        </div>}
      </div>}
    </section>
  );
}
