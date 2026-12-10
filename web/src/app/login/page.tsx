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

interface LoginResponse {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
}

export default function LoginPage() {
  const router = useRouter();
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
      const res = await apiRequest<LoginResponse>('/api/v1/auth/login', {
        method: 'POST',
        body: { email, password },
        skipAuthClearOn401: true,
      });
      setAuthSession(res.accessToken, res.user, res.expiresIn);
      router.push('/courses');
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'UNKNOWN_ERROR', 'Ошибка входа'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (demoEmail: string, demoPass: string) => {
    setEmail(demoEmail);
    setPassword(demoPass);
    setError(null);
  };

  return (
    <div className="grid-2">
      <section className="card">
        <h1 className="page-title">Вход в StudyTrack</h1>
        <p className="muted-sm">
          JWT-токен хранится в памяти вкладки на 60 минут. После перезагрузки страницы
          выполняется повторный вход.
        </p>

        <ErrorBanner error={error} />

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-group">
            <label htmlFor="login-email" className="form-label">
              Email (обязательно)
            </label>
            <input
              id="login-email"
              type="email"
              className="input"
              required
              autoComplete="email"
              placeholder="teacher@studytrack.kz"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {error?.fields?.email && (
              <span className="field-error">{error.fields.email}</span>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="login-password" className="form-label">
              Пароль (обязательно)
            </label>
            <input
              id="login-password"
              type="password"
              className="input"
              required
              autoComplete="current-password"
              placeholder="Не менее 10 символов"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error?.fields?.password && (
              <span className="field-error">{error.fields.password}</span>
            )}
          </div>

          <div className="btn-row">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Проверка данных...' : 'Войти'}
            </button>
            <Link href="/register" className="btn btn-outline">
              Создать аккаунт студента
            </Link>
          </div>
        </form>
      </section>

      <aside className="card">
        <h2 className="section-title">Демонстрационные учетные записи (seed)</h2>
        <p className="muted-sm">
          Нажмите на роль для быстрого заполнения полей при проверке сценариев:
        </p>
        <div className="btn-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fillDemo('teacher@studytrack.kz', 'TeacherPass2026!')}
          >
            Преподаватель курса (teacher@studytrack.kz)
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fillDemo('aliya@studytrack.kz', 'StudentPass2026!')}
          >
            Студент 1 — зачислена (aliya@studytrack.kz)
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fillDemo('timur@studytrack.kz', 'StudentPass2026!')}
          >
            Студент 2 — зачислен (timur@studytrack.kz)
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => fillDemo('outsider@studytrack.kz', 'StudentPass2026!')}
          >
            Посторонний студент — проверка отказа 404 (outsider@studytrack.kz)
          </button>
        </div>
      </aside>
    </div>
  );
}
