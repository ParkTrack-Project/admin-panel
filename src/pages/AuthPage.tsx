import { FormEvent, useState } from 'react';
import { api } from '@/api/client';
import { useSessionStore } from '@/auth/sessionStore';
import { navigate, routeHref } from '@/router/routes';
import { Button, Field, Input } from '@/components/UiKit';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { validateOptionalPhone } from '@/utils/phone';

export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const setSession = useSessionStore(state => state.setSession);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const notifyError = useFeedbackStore(state => state.error);

  const isRegister = mode === 'register';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);

    if (isRegister) {
      const phoneError = validateOptionalPhone(phone);
      if (phoneError) {
        setError(phoneError);
        notifyError(phoneError);
        return;
      }
    }

    setLoading(true);

    try {
      const response = isRegister
        ? await api.auth.register({ email, password, full_name: fullName || undefined, phone: phone || undefined })
        : await api.auth.login({ login: email, password });

      setSession({
        accessToken: response.access_token,
        user: {
          ...response.user,
          permissions: response.user.permissions ?? [],
          partner_memberships: response.user.partner_memberships ?? []
        }
      });
      navigate('dashboard');
    } catch (err: any) {
      setError(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-screen">
      <section className="auth-panel">
        <div className="brand-block auth-brand">
          <div className="brand-mark"></div>
          <div>
            <div className="brand-name">ParkTrack</div>
            <h1 className="brand-subtitle">{isRegister ? 'Регистрация' : 'Вход'}</h1>
          </div>
        </div>

        <form className="auth-form" onSubmit={submit}>
          <Field label="Email">
            <Input
              type="email"
              name="email"
              autoComplete="username"
              spellCheck={false}
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="user@example.com"
              required
            />
          </Field>

          {isRegister && (
            <>
              <Field label="Имя">
                <Input name="full_name" autoComplete="name" value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Иван Петров" />
              </Field>
              <Field label="Телефон">
                <Input type="tel" name="phone" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+79991234567" />
              </Field>
            </>
          )}

          <Field label="Пароль">
            <Input
              type="password"
              name="password"
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </Field>

          {error && <div className="notice error" role="alert">{error}</div>}

          <Button type="submit" disabled={loading || !email || !password}>
            {loading ? 'Проверка…' : isRegister ? 'Создать аккаунт' : 'Войти'}
          </Button>
        </form>

        {!isRegister && (
          <div className="auth-secondary-action">
            <a className="auth-reset-toggle" href={routeHref('password-reset')}>
              Забыли пароль?
            </a>
          </div>
        )}

        <div className="auth-actions">
          <a className="button ghost" href={routeHref(isRegister ? 'login' : 'register')}>
            {isRegister ? 'У меня уже есть аккаунт' : 'Зарегистрироваться'}
          </a>
        </div>
      </section>
    </div>
  );
}
