'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { ErrorBanner } from '@/components/ErrorBanner';
import {
  ApiClientError,
  apiRequest,
  SessionUser,
  setAuthSession,
} from '@/lib/api';

interface RegisterResponse {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
}

export default function RegisterPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiClientError | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await apiRequest<RegisterResponse>('/api/v1/auth/register', {
        method: 'POST',
        body: { displayName, email, password },
        skipAuthClearOn401: true,
      });
      setAuthSession(res.accessToken, res.user, res.expiresIn);
      router.push('/courses');
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'UNKNOWN_ERROR', 'Ошибка регистрации'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="card" style={{ maxWidth: '580px', margin: '0 auto' }}>
      <h1 className="page-title">Регистрация студента</h1>
      <p className="muted-sm">
        Публичная регистрация всегда создает роль «Студент». Роли преподавателя и
        администратора назначаются только защищенной командой seed.
      </p>

      <ErrorBanner error={error} />

      <form onSubmit={handleSubmit} noValidate>
        <div className="form-group">
          <label htmlFor="reg-name" className="form-label">
            Имя и фамилия (обязательно, 2–80 символов)
          </label>
          <input
            id="reg-name"
            type="text"
            className="input"
            required
            minLength={2}
            maxLength={80}
            placeholder="Например: Айжан Калиева"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
          {error?.fields?.displayName && (
            <span className="field-error">{error.fields.displayName}</span>
          )}
        </div>

        <div className="form-group">
          <label htmlFor="reg-email" className="form-label">
            Учебный Email (обязательно, 5–120 символов)
          </label>
          <input
            id="reg-email"
            type="email"
            className="input"
            required
            placeholder="aizhan@studytrack.kz"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <span className="form-hint">Email автоматически приводится к нижнему регистру</span>
          {error?.fields?.email && (
            <span className="field-error">{error.fields.email}</span>
          )}
        </div>

        <div className="form-group">
          <label htmlFor="reg-password" className="form-label">
            Пароль (обязательно, от 10 символов, не более 72 байт UTF-8)
          </label>
          <input
            id="reg-password"
            type="password"
            className="input"
            required
            minLength={10}
            maxLength={72}
            placeholder="Минимум 10 символов"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <span className="form-hint">
            Учитывается ограничение алгоритма bcrypt (не более 72 байт)
          </span>
          {error?.fields?.password && (
            <span className="field-error">{error.fields.password}</span>
          )}
        </div>

        <div className="btn-row">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Создание аккаунта...' : 'Зарегистрироваться'}
          </button>
          <Link href="/login" className="btn btn-outline">
            Уже есть аккаунт? Войти
          </Link>
        </div>
      </form>
    </section>
  );
}
