'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useAuthSession } from '@/components/AppShell';
import { ErrorBanner } from '@/components/ErrorBanner';
import { ApiClientError, apiRequest, graphqlRequest } from '@/lib/api';
import { roleLabel } from '@/lib/format';

interface GqlCoursesData {
  myCourses: {
    page: number;
    limit: number;
    total: number;
    items: Array<{
      id: string;
      code: string;
      title: string;
      categoryName: string;
      teacherName: string;
      status: string;
      startDate: string;
    }>;
  };
}

const MY_COURSES_QUERY = `
  query MyCourses($page: Int!, $limit: Int!) {
    myCourses(page: $page, limit: $limit) {
      page
      limit
      total
      items {
        id
        code
        title
        categoryName
        teacherName
        status
        startDate
      }
    }
  }
`;

export default function ProfilePage() {
  const auth = useAuthSession();
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [gqlData, setGqlData] = useState<GqlCoursesData['myCourses'] | null>(null);

  const loadData = useCallback(async () => {
    if (!auth.user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [meRes, gqlRes] = await Promise.all([
        apiRequest<{ user: { email: string } }>('/api/v1/auth/me'),
        graphqlRequest<GqlCoursesData>(MY_COURSES_QUERY, { page, limit: 10 }),
      ]);
      setVerifiedEmail(meRes.user.email);
      setGqlData(gqlRes.myCourses);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'LOAD_ERROR', 'Не удалось загрузить профиль'),
      );
    } finally {
      setLoading(false);
    }
  }, [auth.user, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!auth.user) {
    return (
      <section className="card">
        <h1 className="page-title">Личный раздел</h1>
        <p className="muted">Для просмотра профиля необходимо выполнить вход в систему.</p>
        <Link href="/login" className="btn btn-primary">
          Перейти ко входу
        </Link>
      </section>
    );
  }

  return (
    <div>
      <section className="card">
        <div className="card-header">
          <h1 className="page-title">Личный раздел пользователя</h1>
          <span className="badge badge-success">{roleLabel(auth.user.role)}</span>
        </div>
        <p className="muted">
          <strong>Имя:</strong> {auth.user.displayName} •{' '}
          <strong>Email (проверен /auth/me):</strong> {verifiedEmail ?? auth.user.email}
        </p>
        <div className="btn-row">
          <Link href="/courses" className="btn btn-primary">
            Открыть каталог моих курсов (REST)
          </Link>
          {auth.user.role === 'student' && (
            <Link href="/results" className="btn btn-secondary">
              Мои итоговые результаты
            </Link>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="section-title">
            Сводка моих курсов через GraphQL Query <code>myCourses(page)</code>
          </h2>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={loadData}
            disabled={loading}
          >
            Обновить GraphQL
          </button>
        </div>
        <p className="muted-sm">
          Клиент запрашивает только выбранные поля (<code>id, code, title, categoryName, teacherName</code>)
          через <code>POST /graphql</code> с переиспользованием серверного <code>CoursesService</code>.
        </p>

        <ErrorBanner error={error} onRetry={loadData} />

        {loading ? (
          <p className="muted">Загрузка данных GraphQL...</p>
        ) : !gqlData || gqlData.items.length === 0 ? (
          <p className="muted">Доступных курсов пока нет.</p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Код</th>
                    <th>Название курса</th>
                    <th>Категория</th>
                    <th>Преподаватель</th>
                    <th>Дата старта</th>
                    <th>Переход</th>
                  </tr>
                </thead>
                <tbody>
                  {gqlData.items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <strong>{c.code}</strong>
                      </td>
                      <td>{c.title}</td>
                      <td>{c.categoryName}</td>
                      <td>{c.teacherName}</td>
                      <td>{c.startDate}</td>
                      <td>
                        <Link href={`/courses/${c.id}`} className="btn btn-outline btn-sm">
                          К курсу
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {gqlData.total > gqlData.limit && (
              <div className="pagination-bar">
                <span className="muted-sm">
                  Страница {gqlData.page} • Всего курсов: {gqlData.total}
                </span>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Назад
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={page * gqlData.limit >= gqlData.total}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Вперед
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
