import { searchId } from '@/searchId';
import { useEffect, useMemo, useRef, useState } from 'react';
import { hasPartnerMemberGrant, useSessionStore } from '@/auth/sessionStore';
import { usePendingChanges } from '@/router/pendingChanges';
import { api, type PartnerMemberResponse, type PartnerResponse, type UserProfileResponse } from '@/api/client';
import { Button, Field, Input, Select, StatusPill } from '@/components/UiKit';
import { BulkActionBar } from '@/components/BulkActionBar';
import { AdminRegistry, readRegistry, useRegistryPreference } from '@/components/AdminRegistry';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { validateOptionalPhone } from '@/utils/phone';
import { formatAccessScope, formatPartnerRole } from '@/utils/accessLabels';
import type { AccessScope } from '@/types';
import { UiIcon } from '@/components/UiIcon';
import { routeHref } from '@/router/routes';
import { confirmPendingChanges } from '@/router/pendingChanges';

type AdminPartner = {
  partner_id: number;
  name: string;
  slug: string;
  contact_email: string | null;
  contact_phone: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
};

type PartnerEditorState = {
  legalName: string;
  slug: string;
  contactEmail: string;
  contactPhone: string;
  isActive: boolean;
};

type InviteMemberState = {
  userId: string;
  userRole: string;
  readScope: AccessScope | string;
  writeScope: AccessScope | string;
  deleteScope: AccessScope | string;
};

type MemberEditorState = {
  userRole: string;
  readScope: AccessScope | string;
  writeScope: AccessScope | string;
  deleteScope: AccessScope | string;
};

function mapPartner(input: PartnerResponse): AdminPartner {
  return {
    partner_id: input.partner_id,
    name: input.legal_name,
    slug: input.slug,
    contact_email: input.contact_email,
    contact_phone: input.contact_phone,
    is_active: input.is_active,
    created_at: input.created_at,
    updated_at: input.updated_at
  };
}

function partnerToEditor(partner: AdminPartner): PartnerEditorState {
  return {
    legalName: partner.name,
    slug: partner.slug,
    contactEmail: partner.contact_email ?? '',
    contactPhone: partner.contact_phone ?? '',
    isActive: partner.is_active
  };
}

function normalizePartnerEditor(editor: PartnerEditorState) {
  return {
    legalName: editor.legalName.trim(),
    slug: editor.slug.trim(),
    contactEmail: editor.contactEmail.trim(),
    contactPhone: editor.contactPhone.trim(),
    isActive: editor.isActive
  };
}

function memberToEditor(member: PartnerMemberResponse): MemberEditorState {
  return {
    userRole: member.user_role,
    readScope: member.read_scope,
    writeScope: member.write_scope,
    deleteScope: member.delete_scope
  };
}

function normalizeMemberEditor(editor: MemberEditorState) {
  return {
    userRole: editor.userRole,
    readScope: editor.readScope,
    writeScope: editor.writeScope,
    deleteScope: editor.deleteScope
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

export default function PartnersAdminPage() {
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const sessionUser = useSessionStore(state => state.user);
  const isAdmin = useSessionStore(state => state.isAdmin());
  const canViewUsers = useSessionStore(state => state.hasPermission('admin.users.view'));
  const canManagePartners = useSessionStore(state => state.hasPermission('admin.partners.manage'));
  const notifySuccess = useFeedbackStore(state => state.success);
  const confirmAction = useFeedbackStore(state => state.confirm);
  const [query, setQuery] = useRegistryPreference<string>('partners', 'search', '');
  const [statusFilter, setStatusFilter] = useRegistryPreference<string>('partners', 'status', 'all');
  const [loading, setLoading] = useState(false);
  const listRead = useRef<AbortController>();
  useEffect(() => () => listRead.current?.abort(), []);
  const [error, setError] = useState<string | undefined>();
  const [partners, setPartners] = useState<AdminPartner[]>([]);
  const [selectedPartnerId, setSelectedPartnerId] = useState<number | undefined>(currentPartnerId);
  const memberTarget = useRef(selectedPartnerId);
  memberTarget.current = selectedPartnerId;
  const canViewMembers = (isAdmin || currentPartnerId === selectedPartnerId)
    && hasPartnerMemberGrant(sessionUser, selectedPartnerId, 'partner_members.view');
  const canManageMembers = isAdmin && selectedPartnerId !== undefined;
  const [selectedPartner, setSelectedPartner] = useState<AdminPartner | undefined>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | undefined>();
  const [editor, setEditor] = useState<PartnerEditorState | null>(null);
  const [saveLoading, setSaveLoading] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>();
  const [showCreate, setShowCreate] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | undefined>();
  const [createForm, setCreateForm] = useState<PartnerEditorState>({
    legalName: '',
    slug: '',
    contactEmail: '',
    contactPhone: '',
    isActive: true
  });
  const [bulkLoading, setBulkLoading] = useState(false);
  const [selectedPartnerIds, setSelectedPartnerIds] = useState<Set<number>>(() => new Set());
  const [memberRows, setMembers] = useState<PartnerMemberResponse[]>([]);
  const [membersFor, setMembersFor] = useState<number>();
  const members = canViewMembers && membersFor === selectedPartnerId ? memberRows : [];
  const [memberQuery, setMemberQuery] = useState('');
  const memberId = searchId(memberQuery);
  const memberTerm = memberQuery.trim().toLocaleLowerCase('ru');
  const matchingMembers = members.filter(member => memberId !== undefined ? member.user_id === memberId
    : [member.full_name, member.email].some(value => value?.toLocaleLowerCase('ru').includes(memberTerm)));
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | undefined>();
  const [selectedMemberUserId, setSelectedMemberUserId] = useState<number | undefined>();
  const [selectedMembers, setSelectedMembers] = useState<Set<number>>(() => new Set());
  const [membersBulkBusy, setMembersBulkBusy] = useState(false);
  const [memberEditor, setMemberEditor] = useState<MemberEditorState | null>(null);
  const [memberSaveLoading, setMemberSaveLoading] = useState(false);
  const [memberSaveError, setMemberSaveError] = useState<string | undefined>();
  const [inviteForm, setInviteForm] = useState<InviteMemberState>({
    userId: '',
    userRole: 'partner_viewer',
    readScope: 'own',
    writeScope: 'own',
    deleteScope: 'own'
  });
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | undefined>();
  const [userOptions, setUserOptions] = useState<UserProfileResponse[]>([]);

  const filteredPartners = useMemo(() => {
    const id = searchId(query);
    return partners.filter(partner => {
      const matchesQuery = id !== undefined ? partner.partner_id === id : !query.trim()
        || partner.name.toLowerCase().includes(query.toLowerCase())
        || partner.slug.toLowerCase().includes(query.toLowerCase());
      const matchesStatus = statusFilter === 'all'
        || (statusFilter === 'active' ? partner.is_active : !partner.is_active);
      return matchesQuery && matchesStatus;
    });
  }, [partners, query, statusFilter]);
  const filteredPartnerIds = useMemo(
    () => filteredPartners.map(partner => partner.partner_id),
    [filteredPartners]
  );

  const selectedMember = members.find(member => member.user_id === selectedMemberUserId);
  const hasPartnerChanges = useMemo(() => {
    if (!selectedPartner || !editor) return false;
    return JSON.stringify(normalizePartnerEditor(editor)) !== JSON.stringify(normalizePartnerEditor(partnerToEditor(selectedPartner)));
  }, [selectedPartner, editor]);
  const hasMemberChanges = useMemo(() => {
    if (!selectedMember || !memberEditor) return false;
    return JSON.stringify(normalizeMemberEditor(memberEditor)) !== JSON.stringify(normalizeMemberEditor(memberToEditor(selectedMember)));
  }, [selectedMember, memberEditor]);
  usePendingChanges(hasPartnerChanges || hasMemberChanges);

  async function loadPartners() {
    listRead.current?.abort();
    const controller = new AbortController();
    listRead.current = controller;
    setLoading(true);
    setError(undefined);
    try {
      const records = await readRegistry(offset => api.partners.list({ top: 100, offset }, controller.signal));
      if (controller.signal.aborted) return;
      const mapped = records.map(mapPartner);
      setPartners(mapped);
      setSelectedPartnerId(current => (
        current && mapped.some(partner => partner.partner_id === current)
          ? current
          : mapped[0]?.partner_id
      ));
    } catch (err: any) {
      if (!controller.signal.aborted) setError(String(err?.message || err));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  async function loadUserOptions() {
    if (!canViewUsers) {
      setUserOptions([]);
      return;
    }
    try {
      const response = await api.users.list({ top: 100, offset: 0 });
      setUserOptions(response.items);
    } catch {
    }
  }

  useEffect(() => {
    loadPartners();
  }, []);

  useEffect(() => {
    loadUserOptions();
  }, [canViewUsers]);

  useEffect(() => {
    if (!filteredPartners.length) {
      setSelectedPartnerId(undefined);
      return;
    }
    if (!selectedPartnerId || !filteredPartners.some(partner => partner.partner_id === selectedPartnerId)) {
      setSelectedPartnerId(filteredPartners[0].partner_id);
    }
  }, [filteredPartners, selectedPartnerId]);

  useEffect(() => {
    setSelectedPartnerIds(prev => {
      const visible = new Set(filteredPartnerIds);
      const next = new Set([...prev].filter(id => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [filteredPartnerIds]);

  useEffect(() => {
    let cancelled = false;

    async function loadPartnerDetail() {
      if (!selectedPartnerId) {
        setSelectedPartner(undefined);
        setEditor(null);
        return;
      }

      setDetailLoading(true);
      setDetailError(undefined);
      try {
        const detail = await api.partners.get(selectedPartnerId);
        if (cancelled) return;
        const mapped = mapPartner(detail);
        setSelectedPartner(mapped);
        setEditor(partnerToEditor(mapped));
        setPartners(prev => prev.map(partner => partner.partner_id === mapped.partner_id ? mapped : partner));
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

    loadPartnerDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedPartnerId]);

  useEffect(() => {
    let cancelled = false;

    async function loadMembers() {
      setMembersFor(undefined);
      setMemberQuery('');
      setSelectedMembers(new Set());
      setSelectedMemberUserId(undefined);
      setMemberEditor(null);
      if (!selectedPartnerId || !canViewMembers) {
        setMembers([]);
        setMembersLoading(false);
        return;
      }

      setMembersLoading(true);
      setMembersError(undefined);
      try {
        const items = await readRegistry(offset => api.partners.listMembers(selectedPartnerId, { top: 100, offset }));
        if (cancelled) return;
        setMembers(items);
        setMembersFor(selectedPartnerId);
        setSelectedMemberUserId(current => (
          current && items.some(member => member.user_id === current)
            ? current
            : items[0]?.user_id
        ));
      } catch (err: any) {
        if (!cancelled) {
          setMembersError(String(err?.message || err));
          setMembers([]);
        }
      } finally {
        if (!cancelled) {
          setMembersLoading(false);
        }
      }
    }

    loadMembers();
    return () => {
      cancelled = true;
    };
  }, [selectedPartnerId, canViewMembers]);

  useEffect(() => {
    if (!selectedMember) {
      setMemberEditor(null);
      return;
    }
    setMemberEditor(memberToEditor(selectedMember));
  }, [selectedMemberUserId, selectedMember?.partner_membership_id]);

  async function onSavePartner() {
    if (saveLoading || !canManagePartners) return;
    if (!selectedPartner || !editor) return;
    const legalName = editor.legalName.trim();
    const slug = editor.slug.trim();
    const contactEmail = editor.contactEmail.trim();
    const contactPhone = editor.contactPhone.trim();

    if (!legalName || !slug || !contactEmail || !contactPhone) {
      setSaveError('Заполните все обязательные поля организации.');
      return;
    }

    const phoneError = validateOptionalPhone(contactPhone);
    if (phoneError) {
      setSaveError(phoneError);
      return;
    }

    setSaveLoading(true);
    setSaveError(undefined);
    try {
      const updated = await api.partners.update(selectedPartner.partner_id, {
        legal_name: legalName,
        contact_email: contactEmail,
        contact_phone: contactPhone,
        is_active: editor.isActive
      });
      const mapped = mapPartner(updated);
      setSelectedPartner(mapped);
      setEditor(partnerToEditor(mapped));
      setPartners(prev => prev.map(partner => partner.partner_id === mapped.partner_id ? mapped : partner));
      notifySuccess('Организация сохранена.');
    } catch (err: any) {
      setSaveError(String(err?.message || err));
    } finally {
      setSaveLoading(false);
    }
  }

  async function onCreatePartner() {
    if (createLoading || !canManagePartners) return;
    const legalName = createForm.legalName.trim();
    const slug = createForm.slug.trim();
    const contactEmail = createForm.contactEmail.trim();
    const contactPhone = createForm.contactPhone.trim();

    if (!legalName || !slug) {
      setCreateError('Заполните все обязательные поля.');
      return;
    }

    const phoneError = validateOptionalPhone(contactPhone);
    if (phoneError) {
      setCreateError(phoneError);
      return;
    }

    setCreateLoading(true);
    setCreateError(undefined);
    try {
      const response = await api.partners.create({
        legal_name: legalName,
        slug,
        contact_email: contactEmail || undefined,
        contact_phone: contactPhone || undefined
      });
      await loadPartners();
      setSelectedPartnerId(response.partner_id);
      setShowCreate(false);
      setCreateForm({
        legalName: '',
        slug: '',
        contactEmail: '',
        contactPhone: '',
        isActive: true
      });
      notifySuccess('Организация создана.');
    } catch (err: any) {
      setCreateError(String(err?.message || err));
    } finally {
      setCreateLoading(false);
    }
  }

  async function onDeletePartner() {
    if (saveLoading || !canManagePartners) return;
    if (!selectedPartner) return;

    const confirmed = await confirmAction({
      title: 'Удалить организацию?',
      message: `Организация "${selectedPartner.name}" будет удалена без возможности восстановления.`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    });

    if (!confirmed) return;

    try {
      await api.partners.remove(selectedPartner.partner_id);
      notifySuccess('Организация удалена.');
      await loadPartners();
    } catch (err: any) {
      setSaveError(String(err?.message || err));
    }
  }

  function toggleSelectedPartner(partnerId: number, checked: boolean) {
    setSelectedPartnerIds(prev => {
      const next = new Set(prev);
      if (checked) {
        next.add(partnerId);
      } else {
        next.delete(partnerId);
      }
      return next;
    });
  }

  async function onBulkSetPartnersActive(isActive: boolean) {
    if (bulkLoading) return;
    if (!selectedPartnerIds.size || !canManagePartners) return;

    setBulkLoading(true);
    setError(undefined);
    try {
      const ids = [...selectedPartnerIds];
      const results = await Promise.allSettled(
        ids.map(partnerId => api.partners.update(partnerId, { is_active: isActive }))
      );
      const updated = results.flatMap(result => result.status === 'fulfilled' ? [mapPartner(result.value)] : []);
      const failed = ids.filter((_, index) => results[index].status === 'rejected');

      setPartners(prev => prev.map(partner => updated.find(item => item.partner_id === partner.partner_id) ?? partner));
      if (selectedPartner && selectedPartnerIds.has(selectedPartner.partner_id)) {
        const nextSelected = updated.find(partner => partner.partner_id === selectedPartner.partner_id);
        if (nextSelected) {
          setSelectedPartner(nextSelected);
          setEditor(previous => previous ? { ...previous, isActive: nextSelected.is_active } : previous);
        }
      }
      setSelectedPartnerIds(new Set(failed));
      if (failed.length) setError(`Не удалось обновить записи: ${failed.join(', ')}.`);
      if (updated.length && !failed.length) notifySuccess(`Организации ${isActive ? 'активированы' : 'деактивированы'}.`);
    } catch (err: any) {
      setError(`Ошибка массового обновления организаций: ${String(err?.message || err)}`);
    } finally {
      setBulkLoading(false);
    }
  }

  async function onBulkDeletePartners() {
    if (bulkLoading) return;
    if (!selectedPartnerIds.size || !canManagePartners) return;

    const confirmed = await confirmAction({
      title: 'Удалить выбранные организации?',
      message: `Будет удалено организаций: ${selectedPartnerIds.size}. Это действие нельзя отменить.`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    });
    if (!confirmed) return;

    setBulkLoading(true);
    setError(undefined);
    try {
      const requested = [...selectedPartnerIds];
      const results = await Promise.allSettled(requested.map(id => api.partners.remove(id)));
      const ids = new Set(requested.filter((_, index) => results[index].status === 'fulfilled'));
      const failed = requested.filter(id => !ids.has(id));
      setPartners(prev => prev.filter(partner => !ids.has(partner.partner_id)));
      setSelectedPartnerIds(new Set(failed));
      if (failed.length) setError(`Не удалось удалить записи: ${failed.join(', ')}.`);
      if (ids.size && !failed.length) notifySuccess('Выбранные организации удалены.');
    } catch (err: any) {
      setError(`Ошибка массового удаления организаций: ${String(err?.message || err)}`);
    } finally {
      setBulkLoading(false);
    }
  }

  async function onInviteMember() {
    if (inviteLoading) return;
    if (!selectedPartnerId || !canManageMembers) return;

    const userId = parseInt(inviteForm.userId, 10);
    if (!Number.isFinite(userId) || userId < 1) {
      setInviteError('Выберите пользователя для добавления.');
      return;
    }

    setInviteLoading(true);
    setInviteError(undefined);
    try {
      await api.partners.inviteMember(selectedPartnerId, {
        user_id: userId,
        user_role: inviteForm.userRole,
        read_scope: inviteForm.readScope,
        write_scope: inviteForm.writeScope,
        delete_scope: inviteForm.deleteScope
      });
      notifySuccess('Сотрудник добавлен в организацию.');
      if (memberTarget.current !== selectedPartnerId) return;
      setInviteForm({
        userId: '',
        userRole: 'partner_viewer',
        readScope: 'own',
        writeScope: 'own',
        deleteScope: 'own'
      });
      const items = await readRegistry(offset => api.partners.listMembers(selectedPartnerId, { top: 100, offset }));
      if (memberTarget.current !== selectedPartnerId) return;
      setMembers(items);
      setMembersFor(selectedPartnerId);
      setSelectedMemberUserId(items.at(-1)?.user_id);
    } catch (err: any) {
      if (memberTarget.current === selectedPartnerId) setInviteError(String(err?.message || err));
    } finally {
      setInviteLoading(false);
    }
  }

  async function onSaveMember() {
    if (memberSaveLoading) return;
    if (!selectedPartnerId || !selectedMember || !memberEditor || !canManageMembers) return;

    setMemberSaveLoading(true);
    setMemberSaveError(undefined);
    try {
      const updated = await api.partners.updateMember(selectedPartnerId, selectedMember.user_id, {
        user_role: memberEditor.userRole,
        read_scope: memberEditor.readScope,
        write_scope: memberEditor.writeScope,
        delete_scope: memberEditor.deleteScope
      });
      notifySuccess('Доступ сотрудника обновлён.');
      if (memberTarget.current !== selectedPartnerId) return;
      setMembers(prev => prev.map(member => member.user_id === updated.user_id ? updated : member));
      setMemberEditor(memberToEditor(updated));
    } catch (err: any) {
      if (memberTarget.current === selectedPartnerId) setMemberSaveError(String(err?.message || err));
    } finally {
      setMemberSaveLoading(false);
    }
  }

  async function onRemoveMember() {
    if (!selectedPartnerId || !selectedMember || !canManageMembers) return;

    const confirmed = await confirmAction({
      title: 'Удалить сотрудника из организации?',
      message: `${selectedMember.email} будет отключён от организации.`,
      confirmLabel: 'Отключить',
      cancelLabel: 'Отмена',
      tone: 'danger'
    });

    if (!confirmed || memberTarget.current !== selectedPartnerId) return;

    try {
      await api.partners.removeMember(selectedPartnerId, selectedMember.user_id);
      notifySuccess('Сотрудник отключён от организации.');
      if (memberTarget.current !== selectedPartnerId) return;
      setMembers(current => current.filter(member => member.user_id !== selectedMember.user_id));
      setSelectedMembers(previous => new Set([...previous].filter(id => id !== selectedMember.user_id)));
      setSelectedMemberUserId(undefined);
    } catch (err: any) {
      if (memberTarget.current === selectedPartnerId) setMemberSaveError(String(err?.message || err));
    }
  }

  async function removeSelectedMembers() {
    if (membersBulkBusy || !selectedPartnerId || !canManageMembers || !selectedMembers.size) return;
    if (!await confirmPendingChanges()) return;
    setMembersBulkBusy(true);
    try {
      const ids = [...selectedMembers];
      if (!await confirmAction({ title: 'Отключить сотрудников от организации?', message: `Выбрано сотрудников: ${ids.length}.`,
        confirmLabel: 'Отключить', cancelLabel: 'Отмена', tone: 'danger' }) || memberTarget.current !== selectedPartnerId) return;
      const results = await Promise.allSettled(ids.map(id => api.partners.removeMember(selectedPartnerId, id)));
      if (memberTarget.current !== selectedPartnerId) return;
      const removed = new Set(ids.filter((_, index) => results[index].status === 'fulfilled'));
      setMembers(previous => previous.filter(member => !removed.has(member.user_id)));
      setSelectedMembers(new Set(ids.filter(id => !removed.has(id))));
      if (selectedMemberUserId && removed.has(selectedMemberUserId)) setSelectedMemberUserId(undefined);
      setMembersError(removed.size !== ids.length ? 'Часть сотрудников не удалось отключить.' : undefined);
      if (removed.size) notifySuccess(`Отключено сотрудников: ${removed.size}.`);
    } finally { setMembersBulkBusy(false); }
  }

  return (
    <section className="page-stack">
      <div className="page-heading">
        <div>
          <h1>Организации</h1>
          <p>Карточки организаций и управление сотрудниками.</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Button variant={showCreate ? 'outline' : 'primary'} onClick={() => setShowCreate(value => !value)} disabled={!canManagePartners}>
            <UiIcon name={showCreate ? 'x' : 'plus'} /> {showCreate ? 'Скрыть форму' : 'Создать организацию'}
          </Button>
          <Button variant="ghost" onClick={loadPartners} disabled={loading}>
            {loading ? 'Загрузка...' : 'Обновить'}
          </Button>
        </div>
      </div>

      <div className="metric-grid">
        <div className="metric-card">
          <div className="metric-label">Организаций</div>
          <div className="metric-value">{partners.length}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Активных</div>
          <div className="metric-value">{partners.filter(partner => partner.is_active).length}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Сотрудников</div>
          <div className="metric-value">{members.length}</div>
        </div>
      </div>

      <div className="filter-bar">
        <Field label="Поиск">
          <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Название, код или ID" />
        </Field>
        <Field label="Статус">
          <Select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="all">Все</option>
            <option value="active">Активные</option>
            <option value="inactive">Неактивные</option>
          </Select>
        </Field>
        <Button variant="ghost" onClick={loadPartners} disabled={loading}>
          {loading ? 'Загрузка...' : 'Применить'}
        </Button>
      </div>

      {selectedPartnerIds.size > 0 && <BulkActionBar
        selectedCount={selectedPartnerIds.size}
        totalCount={filteredPartners.length}
        busy={bulkLoading}
        canMutate={canManagePartners}
        onActivate={() => onBulkSetPartnersActive(true)}
        onDeactivate={() => onBulkSetPartnersActive(false)}
        onDelete={onBulkDeletePartners}
      />}

      {error && <div className="notice error" role="alert">{error}</div>}

      {showCreate && (
        <div className="section-panel profile-form-panel">
          <h2>Новая организация</h2>
          <div className="profile-form-grid">
            <Field label="Название" htmlFor="create-partner-name" error={createError && !createForm.legalName.trim() ? 'Укажите название.' : undefined}>
              <Input id="create-partner-name" value={createForm.legalName} onChange={e => setCreateForm(prev => ({ ...prev, legalName: e.target.value }))} />
            </Field>
            <Field label="Код организации" htmlFor="create-partner-slug" error={createError && !createForm.slug.trim() ? 'Укажите код организации.' : undefined}>
              <Input id="create-partner-slug" value={createForm.slug} onChange={e => setCreateForm(prev => ({ ...prev, slug: e.target.value }))} />
            </Field>
            <Field label="Контактный email" htmlFor="create-partner-email">
              <Input id="create-partner-email" value={createForm.contactEmail} onChange={e => setCreateForm(prev => ({ ...prev, contactEmail: e.target.value }))} />
            </Field>
            <Field label="Контактный телефон" htmlFor="create-partner-phone" error={createError ? validateOptionalPhone(createForm.contactPhone) || undefined : undefined}>
              <Input id="create-partner-phone" value={createForm.contactPhone} onChange={e => setCreateForm(prev => ({ ...prev, contactPhone: e.target.value }))} />
            </Field>
          </div>
          {createError && <div className="notice error" role="alert">{createError}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button onClick={onCreatePartner} disabled={createLoading || !canManagePartners}>
              {createLoading ? 'Создание...' : 'Создать организацию'}
            </Button>
          </div>
        </div>
      )}

      <div className="contract-grid">
        <AdminRegistry<AdminPartner> registry="partners" label="Организации" rows={filteredPartners} identify={row => row.partner_id}
          active={selectedPartnerId} open={setSelectedPartnerId} loading={loading} busy={bulkLoading}
          filterKey={JSON.stringify([query, statusFilter])}
          selection={canManagePartners ? {
            ids: selectedPartnerIds, onToggle: toggleSelectedPartner,
            onSelectAll: checked => setSelectedPartnerIds(checked ? new Set(filteredPartnerIds) : new Set())
          } : undefined}
          empty={error ? 'Реестр недоступен.' : partners.length ? 'По выбранным условиям ничего не найдено.' : 'Организаций пока нет.'}
          columns={[
            { key: 'name', label: 'Организация', value: partner => partner.name, sort: partner => partner.name },
            { key: 'id', label: 'ID', value: row => '#' + row.partner_id, sort: row => row.partner_id },
            { key: 'email', label: 'Контактный email', value: partner => partner.contact_email || '—', sort: partner => partner.contact_email ?? '' },
            { key: 'slug', label: 'Код организации', value: partner => partner.slug, sort: partner => partner.slug },
            { key: 'status', label: 'Состояние', value: row => <StatusPill tone={row.is_active ? 'success' : 'neutral'}>
              {row.is_active ? 'Активный' : 'Отключён'}</StatusPill>, sort: row => Number(row.is_active) }
          ]} />

        <div className="section-panel contract-detail-panel">
          {detailLoading && <div className="empty-state" role="status">Загрузка организации...</div>}
          {!detailLoading && detailError && <div className="notice error" role="alert">{detailError}</div>}
          {!detailLoading && !detailError && selectedPartner && editor && (
            <>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <h2 style={{ margin: 0 }}>{selectedPartner.name}</h2>
                  <div className="small">Partner #{selectedPartner.partner_id}</div>
                </div>
                <span className={`status-pill ${selectedPartner.is_active ? 'active' : 'paused'}`}>
                  {selectedPartner.is_active ? 'Активен' : 'Неактивен'}
                </span>
              </div>

              <div className="details-grid contract-detail-grid">
                <div className="detail-card">
                  <div className="metric-label">Создан</div>
                  <div className="detail-value">{formatDate(selectedPartner.created_at)}</div>
                </div>
                <div className="detail-card">
                  <div className="metric-label">Обновлён</div>
                  <div className="detail-value">{formatDate(selectedPartner.updated_at)}</div>
                </div>
                <div className="detail-card">
                  <div className="metric-label">Slug</div>
                  <div className="detail-value">{selectedPartner.slug}</div>
                </div>
                <div className="detail-card">
                  <div className="metric-label">Сотрудников</div>
                  <div className="detail-value">{members.length}</div>
                </div>
              </div>

              <div className="profile-form-grid">
                <Field label="Название" htmlFor="edit-partner-name" error={saveError && !editor.legalName.trim() ? 'Укажите название.' : undefined}>
                  <Input id="edit-partner-name"
                    disabled={!canManagePartners}
                    value={editor.legalName}
                    onChange={e => {
                      setSaveError(undefined);
                      setEditor(prev => prev ? ({ ...prev, legalName: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Код организации" htmlFor="edit-partner-slug">
                  <Input id="edit-partner-slug" value={editor.slug} disabled />
                </Field>
                <Field label="Контактный email" htmlFor="edit-partner-email" error={saveError && !editor.contactEmail.trim() ? 'Укажите email.' : undefined}>
                  <Input id="edit-partner-email"
                    disabled={!canManagePartners}
                    value={editor.contactEmail}
                    onChange={e => {
                      setSaveError(undefined);
                      setEditor(prev => prev ? ({ ...prev, contactEmail: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Контактный телефон" htmlFor="edit-partner-phone" error={saveError ? (!editor.contactPhone.trim() ? 'Укажите телефон.' : validateOptionalPhone(editor.contactPhone) || undefined) : undefined}>
                  <Input id="edit-partner-phone"
                    disabled={!canManagePartners}
                    value={editor.contactPhone}
                    onChange={e => {
                      setSaveError(undefined);
                      setEditor(prev => prev ? ({ ...prev, contactPhone: e.target.value }) : prev);
                    }}
                  />
                </Field>
                <Field label="Статус">
                  <label className="zone-flag-toggle">
                    <input
                      disabled={!canManagePartners}
                      type="checkbox"
                      checked={editor.isActive}
                      onChange={e => {
                        setSaveError(undefined);
                        setEditor(prev => prev ? ({ ...prev, isActive: e.target.checked }) : prev);
                      }}
                    />
                    <span className="small">Организация активна</span>
                  </label>
                </Field>
              </div>

              {saveError && <div className="notice error" role="alert">{saveError}</div>}

              <div className="row" style={{ justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setSaveError(undefined);
                    setEditor(partnerToEditor(selectedPartner));
                  }}
                  disabled={saveLoading || !hasPartnerChanges || !canManagePartners}
                >
                  Сбросить
                </Button>
                <Button onClick={onSavePartner} disabled={saveLoading || !hasPartnerChanges || !canManagePartners}>
                  {saveLoading ? 'Сохранение...' : 'Сохранить организацию'}
                </Button>
                <Button variant="danger" onClick={onDeletePartner} disabled={saveLoading || !canManagePartners}>
                  Удалить организацию
                </Button>
              </div>

              <div className="contract-memberships">
                <h3>Сотрудники организации</h3>
                {!canViewMembers && <div className="notice warning">Недостаточно прав для просмотра сотрудников организации.</div>}
                {membersError && <div className="notice warning" role="status">{membersError}</div>}
                {membersLoading && <div className="empty-state" role="status">Загрузка сотрудников...</div>}
                {canViewMembers && <>
                  <Input type="search" aria-label="Поиск сотрудников" placeholder="Имя, email или ID сотрудника"
                    value={memberQuery} disabled={membersBulkBusy} onChange={event => {
                      setMemberQuery(event.target.value);
                      setSelectedMembers(new Set());
                    }} />
                  {canManageMembers && selectedMembers.size > 0 && <div className="row">
                    <span>Выбрано: {selectedMembers.size}</span>
                    <Button variant="danger" disabled={membersBulkBusy} onClick={() => void removeSelectedMembers()}>Отключить выбранных</Button>
                    <Button variant="ghost" onClick={() => setSelectedMembers(new Set())}>Снять выделение</Button>
                  </div>}
                  <AdminRegistry<PartnerMemberResponse> registry="organization-members" label="Сотрудники организации" rows={matchingMembers} identify={member => member.user_id}
                    active={selectedMemberUserId} open={async id => { if (await confirmPendingChanges()) setSelectedMemberUserId(id); }} loading={membersLoading} busy={membersBulkBusy}
                    filterKey={JSON.stringify([selectedPartnerId, memberQuery])} empty={memberTerm ? 'Сотрудники не найдены.' : 'У организации пока нет сотрудников.'}
                    selection={canManageMembers ? {
                      ids: selectedMembers,
                      onToggle: (id, checked) => setSelectedMembers(previous => { const next = new Set(previous); if (checked) next.add(id); else next.delete(id); return next; }),
                      onSelectAll: checked => setSelectedMembers(checked ? new Set(matchingMembers.map(member => member.user_id)) : new Set())
                    } : undefined}
                    columns={[
                      { key: 'name', label: 'Сотрудник', value: member => member.full_name || member.email, sort: member => member.full_name || member.email },
                      { key: 'id', label: 'ID', value: row => '#' + row.user_id, sort: row => row.user_id },
                      { key: 'email', label: 'Email', value: member => member.email },
                      { key: 'role', label: 'Роль', value: member => formatPartnerRole(member.user_role) },
                      { key: 'read', label: 'Чтение', value: member => formatAccessScope(member.read_scope) },
                      { key: 'write', label: 'Изменение', value: member => formatAccessScope(member.write_scope) },
                      { key: 'delete', label: 'Удаление', value: member => formatAccessScope(member.delete_scope) },
                      { key: 'profile', label: 'Профиль', value: member => <a href={routeHref('users', { userId: String(member.user_id) })} title="Открыть профиль" aria-label={`Открыть профиль ${member.full_name || member.email}`}><UiIcon name="chevron-right" /></a> }
                    ]} />
                </>}
              </div>

              {selectedMember && memberEditor && (
                <div className="section-panel profile-form-panel" style={{ padding: 12 }}>
                  <h2>Доступ сотрудника</h2>
                  <div className="small">{selectedMember.email}</div>
                  <div className="profile-form-grid">
                    <Field label="Роль в организации">
                      <Select
                        disabled={!canManageMembers}
                        value={memberEditor.userRole}
                        onChange={e => {
                          setMemberSaveError(undefined);
                          setMemberEditor(prev => prev ? ({ ...prev, userRole: e.target.value }) : prev);
                        }}
                      >
                        {memberRoleOptions.map(role => <option key={role} value={role}>{formatPartnerRole(role)}</option>)}
                      </Select>
                    </Field>
                    <Field label="Доступ на чтение">
                      <Select
                        disabled={!canManageMembers}
                        value={memberEditor.readScope}
                        onChange={e => {
                          setMemberSaveError(undefined);
                          setMemberEditor(prev => prev ? ({ ...prev, readScope: e.target.value }) : prev);
                        }}
                      >
                        {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                      </Select>
                    </Field>
                    <Field label="Доступ на изменение">
                      <Select
                        disabled={!canManageMembers}
                        value={memberEditor.writeScope}
                        onChange={e => {
                          setMemberSaveError(undefined);
                          setMemberEditor(prev => prev ? ({ ...prev, writeScope: e.target.value }) : prev);
                        }}
                      >
                        {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                      </Select>
                    </Field>
                    <Field label="Доступ на удаление">
                      <Select
                        disabled={!canManageMembers}
                        value={memberEditor.deleteScope}
                        onChange={e => {
                          setMemberSaveError(undefined);
                          setMemberEditor(prev => prev ? ({ ...prev, deleteScope: e.target.value }) : prev);
                        }}
                      >
                        {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                      </Select>
                    </Field>
                  </div>
                  {memberSaveError && <div className="notice error" role="alert">{memberSaveError}</div>}
                  <div className="row" style={{ justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setMemberSaveError(undefined);
                        setMemberEditor(memberToEditor(selectedMember));
                      }}
                      disabled={memberSaveLoading || !hasMemberChanges || !canManageMembers}
                    >
                      Сбросить
                    </Button>
                    <Button onClick={onSaveMember} disabled={memberSaveLoading || !hasMemberChanges || !canManageMembers}>
                      {memberSaveLoading ? 'Сохранение...' : 'Сохранить доступ'}
                    </Button>
                    <Button variant="danger" onClick={onRemoveMember} disabled={memberSaveLoading || !canManageMembers}>
                      Отключить сотрудника
                    </Button>
                  </div>
                </div>
              )}

              <div className="section-panel profile-form-panel" style={{ padding: 12 }}>
                <h2>Добавить сотрудника</h2>
                {!canManageMembers && <div className="notice warning">Недостаточно прав для добавления сотрудников.</div>}
                {canManageMembers && !canViewUsers && <div className="notice warning">Нет доступа к списку пользователей, поэтому выбрать сотрудника нельзя.</div>}
                <div className="profile-form-grid">
                  <Field label="Пользователь">
                    <Select
                      value={inviteForm.userId}
                      disabled={!canManageMembers || !canViewUsers}
                      onChange={e => {
                        setInviteError(undefined);
                        setInviteForm(prev => ({ ...prev, userId: e.target.value }));
                      }}
                    >
                      <option value="">Выберите пользователя</option>
                      {userOptions.map(user => (
                        <option key={user.user_id} value={user.user_id}>
                          {user.email}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Роль в организации">
                    <Select
                      value={inviteForm.userRole}
                      disabled={!canManageMembers || !canViewUsers}
                      onChange={e => setInviteForm(prev => ({ ...prev, userRole: e.target.value }))}
                    >
                      {memberRoleOptions.map(role => <option key={role} value={role}>{formatPartnerRole(role)}</option>)}
                    </Select>
                  </Field>
                  <Field label="Доступ на чтение">
                    <Select
                      value={inviteForm.readScope}
                      disabled={!canManageMembers || !canViewUsers}
                      onChange={e => setInviteForm(prev => ({ ...prev, readScope: e.target.value }))}
                    >
                      {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                    </Select>
                  </Field>
                  <Field label="Доступ на изменение">
                    <Select
                      value={inviteForm.writeScope}
                      disabled={!canManageMembers || !canViewUsers}
                      onChange={e => setInviteForm(prev => ({ ...prev, writeScope: e.target.value }))}
                    >
                      {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                    </Select>
                  </Field>
                  <Field label="Доступ на удаление">
                    <Select
                      value={inviteForm.deleteScope}
                      disabled={!canManageMembers || !canViewUsers}
                      onChange={e => setInviteForm(prev => ({ ...prev, deleteScope: e.target.value }))}
                    >
                      {scopeOptions.map(scope => <option key={scope} value={scope}>{formatAccessScope(scope)}</option>)}
                    </Select>
                  </Field>
                </div>
                {inviteError && <div className="notice error" role="alert">{inviteError}</div>}
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <Button onClick={onInviteMember} disabled={inviteLoading || !canManageMembers || !canViewUsers}>
                    {inviteLoading ? 'Добавление...' : 'Добавить сотрудника'}
                  </Button>
                </div>
              </div>
            </>
          )}
          {!detailLoading && !detailError && !selectedPartner && (
            <div className="empty-state">Выберите организацию из списка, чтобы открыть карточку.</div>
          )}
        </div>
      </div>
    </section>
  );
}
