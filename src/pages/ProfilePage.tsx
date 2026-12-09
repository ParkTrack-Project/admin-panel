import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '@/auth/sessionStore';
import { api } from '@/api/client';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { Button, Field, Input } from '@/components/UiKit';
import { validateOptionalPhone } from '@/utils/phone';
import { formatAccessScope, formatGlobalRole, formatPartnerRole } from '@/utils/accessLabels';
import { usePendingChanges } from '@/router/pendingChanges';

type FormError = { message: string; field?: string };

function useFocusInvalidField(error?: FormError) {
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (!error?.field) return;
    const control = form.current?.elements.namedItem(error.field);
    if (control instanceof HTMLElement) control.focus();
  }, [error]);
  return form;
}

function fieldError(error: FormError | undefined, field: string) {
  return error?.field === field ? error.message : undefined;
}

export default function ProfilePage() {
  const user = useSessionStore(s => s.user);
  const accessToken = useSessionStore(s => s.accessToken);
  const currentPartnerId = useSessionStore(s => s.currentPartnerId);
  const setSession = useSessionStore(s => s.setSession);
  const notifySuccess = useFeedbackStore(state => state.success);
  const [profileForm, setProfileForm] = useState({
    email: '',
    fullName: '',
    phone: ''
  });
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<FormError>();
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<FormError>();
  const profileFormRef = useFocusInvalidField(profileError);
  const passwordFormRef = useFocusInvalidField(passwordError);
  const role = formatGlobalRole(user?.global_role);
  const memberships = user?.partner_memberships ?? [];
  const hasProfileChanges = useMemo(() => (
    profileForm.email.trim() !== (user?.email ?? '') || profileForm.fullName.trim() !== (user?.full_name ?? '')
    || profileForm.phone.trim() !== (user?.phone ?? '')
  ), [profileForm, user?.email, user?.full_name, user?.phone]);
  usePendingChanges(hasProfileChanges || Object.values(passwordForm).some(Boolean));

  useEffect(() => {
    if (!user) return;
    setProfileForm({
      email: user.email,
      fullName: user.full_name ?? '',
      phone: user.phone ?? ''
    });
  }, [user?.user_id, user?.email, user?.full_name, user?.phone]);

  if (!user) {
    return (
      <section className="page-stack">
        <div className="empty-state">Профиль пока недоступен. Войдите в систему ещё раз.</div>
      </section>
    );
  }

  const currentUser = user;

  async function onSaveProfile() {
    const email = profileForm.email.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setProfileError({ field: 'email', message: 'Укажите корректный email.' }); return; }
    const fullName = profileForm.fullName.trim();
    const phone = profileForm.phone.trim();

    if (!fullName) {
      setProfileError({ field: 'full_name', message: 'Имя не должно быть пустым.' });
      return;
    }

    if (fullName.length > 200) {
      setProfileError({ field: 'full_name', message: 'Имя должно быть короче 200 символов.' });
      return;
    }

    const phoneError = validateOptionalPhone(phone);
    if (phoneError) {
      setProfileError({ field: 'phone', message: phoneError });
      return;
    }

    setProfileSaving(true);
    setProfileError(undefined);

    try {
      const patch = {
        email,
        full_name: fullName,
        phone: phone || null
      };

      const updated = await api.users.updateMe(patch);
      setSession({
        accessToken,
        currentPartnerId,
        user: {
          ...currentUser,
          user_id: updated.user_id,
          email: updated.email,
          full_name: updated.full_name,
          phone: updated.phone ?? null,
          global_role: updated.global_role ?? updated.global_roles?.[0] ?? currentUser.global_role,
          is_active: updated.is_active ?? currentUser.is_active,
          is_email_verified: updated.is_email_verified ?? currentUser.is_email_verified,
          created_at: updated.created_at ?? currentUser.created_at,
          updated_at: updated.updated_at ?? currentUser.updated_at,
          permissions: currentUser.permissions,
          partner_memberships: currentUser.partner_memberships
        }
      });
      notifySuccess('Профиль сохранён.');
    } catch (error: any) {
      setProfileError({ message: String(error?.message || error) });
    } finally {
      setProfileSaving(false);
    }
  }

  async function onChangePassword() {
    if (!passwordForm.currentPassword.trim()) {
      setPasswordError({ field: 'old_password', message: 'Введите текущий пароль.' });
      return;
    }

    if (passwordForm.newPassword.length < 8) {
      setPasswordError({ field: 'new_password', message: 'Новый пароль должен содержать минимум 8 символов.' });
      return;
    }

    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordError({ field: 'confirm_password', message: 'Подтверждение пароля не совпадает.' });
      return;
    }

    setPasswordSaving(true);
    setPasswordError(undefined);

    try {
      await api.users.updatePassword({
        old_password: passwordForm.currentPassword,
        new_password: passwordForm.newPassword
      });
      notifySuccess('Пароль обновлён.');

      setPasswordForm({
        currentPassword: '',
        newPassword: '',
        confirmPassword: ''
      });
    } catch (error: any) {
      setPasswordError({ message: String(error?.message || error) });
    } finally {
      setPasswordSaving(false);
    }
  }

  return (
    <section className="page-stack">
      <div className="page-heading">
        <div>
          <h1>Профиль</h1>
          <p>{user.email}</p>
        </div>
      </div>

      <div className="details-grid">
        <Detail label="Имя" value={user.full_name || '—'} />
        <Detail label="Телефон" value={user.phone || '—'} />
        <Detail label="Глобальная роль" value={role} />
        <Detail label="Email подтверждён" value={user.is_email_verified === false ? 'Нет' : 'Да'} />
        <Detail label="Статус" value={user.is_active === false ? 'Неактивен' : 'Активен'} />
      </div>

      <div className="details-grid profile-panels-grid">
        <form className="section-panel profile-form-panel" ref={profileFormRef} noValidate onSubmit={event => {
          event.preventDefault();
          if (!profileSaving && hasProfileChanges) void onSaveProfile();
        }}>
          <h2>Данные аккаунта</h2>
          <div className="profile-form-grid">
            <Field label="Email" error={fieldError(profileError, 'email')}>
              <Input type="email" name="email" autoComplete="email" required spellCheck={false} value={profileForm.email} onChange={event => { setProfileError(undefined); setProfileForm(prev => ({ ...prev, email: event.target.value })); }} />
            </Field>
            <Field label="Полное имя" error={fieldError(profileError, 'full_name')}>
              <Input
                name="full_name" autoComplete="name" required
                value={profileForm.fullName}
                onChange={e => {
                  setProfileError(undefined);
                  setProfileForm(prev => ({ ...prev, fullName: e.target.value }));
                }}
                placeholder="Введите имя"
              />
            </Field>
            <Field label="Телефон" error={fieldError(profileError, 'phone')}>
              <Input
                type="tel" name="phone" autoComplete="tel"
                value={profileForm.phone}
                onChange={e => {
                  setProfileError(undefined);
                  setProfileForm(prev => ({ ...prev, phone: e.target.value }));
                }}
                placeholder="+79991234567"
              />
            </Field>
            <Field label="Текущая организация">
              <Input value={currentPartnerId === undefined ? 'Все организации' : `#${currentPartnerId}`} disabled />
            </Field>
          </div>
          {profileError && !profileError.field && <div className="notice error" role="alert">{profileError.message}</div>}
          <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Button
              variant="ghost"
              onClick={() => {
                setProfileError(undefined);
                setProfileForm({
                  email: user.email,
                  fullName: user.full_name ?? '',
                  phone: user.phone ?? ''
                });
              }}
              disabled={profileSaving || !hasProfileChanges}
            >
              Сбросить
            </Button>
            <Button type="submit" disabled={profileSaving || !hasProfileChanges}>
              {profileSaving ? 'Сохранение...' : 'Сохранить профиль'}
            </Button>
          </div>
        </form>

        <form className="section-panel profile-form-panel" ref={passwordFormRef} noValidate onSubmit={event => {
          event.preventDefault();
          if (!passwordSaving && passwordForm.newPassword && passwordForm.confirmPassword) void onChangePassword();
        }}>
          <h2>Смена пароля</h2>
          <input type="hidden" name="username" autoComplete="username" value={user.email} />
          <div className="profile-form-grid">
            <Field label="Текущий пароль" error={fieldError(passwordError, 'old_password')}>
              <Input
                type="password"
                name="old_password" autoComplete="current-password" required
                value={passwordForm.currentPassword}
                onChange={e => {
                  setPasswordError(undefined);
                  setPasswordForm(prev => ({ ...prev, currentPassword: e.target.value }));
                }}
                placeholder="Введите текущий пароль"
              />
            </Field>
            <Field label="Новый пароль" error={fieldError(passwordError, 'new_password')}>
              <Input
                type="password"
                name="new_password" autoComplete="new-password" required
                value={passwordForm.newPassword}
                onChange={e => {
                  setPasswordError(undefined);
                  setPasswordForm(prev => ({ ...prev, newPassword: e.target.value }));
                }}
                placeholder="Минимум 8 символов"
              />
            </Field>
            <Field label="Подтверждение" error={fieldError(passwordError, 'confirm_password')}>
              <Input
                type="password"
                name="confirm_password" autoComplete="new-password" required
                value={passwordForm.confirmPassword}
                onChange={e => {
                  setPasswordError(undefined);
                  setPasswordForm(prev => ({ ...prev, confirmPassword: e.target.value }));
                }}
                placeholder="Повторите новый пароль"
              />
            </Field>
          </div>
          {passwordError && !passwordError.field && <div className="notice error" role="alert">{passwordError.message}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button
              type="submit"
              disabled={passwordSaving || !passwordForm.newPassword || !passwordForm.confirmPassword}
            >
              {passwordSaving ? 'Обновление...' : 'Обновить пароль'}
            </Button>
          </div>
        </form>
      </div>

      <div className="section-panel">
        <h2 id="profile-memberships-title">Доступы к организациям</h2>
        {memberships.length ? <div className="table-scroll" tabIndex={0} role="region" aria-labelledby="profile-memberships-title">
          <table className="accessible-data-table profile-memberships-table" aria-labelledby="profile-memberships-title">
            <thead><tr>
              {['Организация', 'Роль', 'Чтение', 'Запись', 'Удаление', 'Статус'].map(label => <th key={label} scope="col">{label}</th>)}
            </tr></thead>
            <tbody>
            {memberships.map(m => (
              <tr key={`${m.partner_id}-${m.role}`}>
                <th scope="row">#{m.partner_id}</th>
                <td>{formatPartnerRole(m.role)}</td>
                <td>{formatAccessScope(m.read_scope)}</td>
                <td>{formatAccessScope(m.write_scope)}</td>
                <td>{formatAccessScope(m.delete_scope)}</td>
                <td><span className={`status-pill ${m.is_active === false ? 'paused' : 'active'}`}>
                  {m.is_active === false ? 'Неактивен' : 'Активен'}
                </span></td>
              </tr>
            ))}
            </tbody>
          </table>
        </div> : <div className="empty-state" role="status">Нет доступов к организациям</div>}
      </div>
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="detail-card">
      <div className="metric-label">{label}</div>
      <div className="detail-value">{value}</div>
    </div>
  );
}
