'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useAuthSession } from '@/components/AppShell';
import { ErrorBanner } from '@/components/ErrorBanner';
import { ApiClientError, apiRequest } from '@/lib/api';
import { formatAlmatyDateTime } from '@/lib/format';
import { onRealtimeEvent } from '@/lib/socket';

interface ResultItem {
  assignmentId: string;
  assignmentTitle: string;
  courseId: string;
  courseTitle: string;
  courseCode: string;
  dueAt: string;
  maxScore: number;
  effectiveScore: number | null;
  gradedVersionNumber: number | null;
  latestVersionNumber: number | null;
  versionsCount: number;
  hasLateSubmission: boolean;
}

interface CourseTotalRow {
  courseId: string;
  courseTitle: string;
  earnedScore: number;
  maxPossibleScore: number;
  gradedCount: number;
  assignmentsCount: number;
}

export default function PersonalResultsPage() {
  const auth = useAuthSession();
  const [items, setItems] = useState<ResultItem[]>([]);
  const [courseTotals, setCourseTotals] = useState<CourseTotalRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiClientError | null>(null);

  const limit = 20;

  const loadResults = useCallback(async () => {
    if (!auth.user || auth.user.role !== 'student') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const res = await apiRequest<{
        items: ResultItem[];
        courseTotals: CourseTotalRow[];
        total: number;
      }>(`/api/v1/results/my?page=${page}&limit=${limit}`);
      setItems(res.items);
      setCourseTotals(res.courseTotals);
      setTotal(res.total);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'LOAD_ERROR', 'Ошибка загрузки результатов'),
      );
    } finally {
      setLoading(false);
    }
  }, [auth.user, page]);

  useEffect(() => {
    loadResults();
  }, [loadResults]);

  useEffect(() => {
    const unsub = onRealtimeEvent((ev) => {
      if (ev.type === 'grade.changed' || ev.type === 'reconnected') {
        loadResults();
      }
    });
    return unsub;
  }, [loadResults]);

  if (!auth.user) {
    return (
      <section className="card">
        <h1 className="page-title">Личные результаты</h1>
        <p className="muted">Войдите как студент для просмотра результатов.</p>
        <Link href="/login" className="btn btn-primary">
          Войти
        </Link>
      </section>
    );
  }

  // Явное состояние forbidden для не-студентов (раздел 8.4 ТЗ)
  if (auth.user.role !== 'student') {
    return (
      <section className="card">
        <h1 className="page-title">403 — Доступ ограничен ролью</h1>
        <p className="muted">
          Экран личных учебных результатов доступен только для роли «Студент». Для
          просмотра успеваемости группы откройте отчет нужного курса.
        </p>
        <Link href="/courses" className="btn btn-primary">
          Перейти к моим курсам
        </Link>
      </section>
    );
  }

  return (
    <div>
      <section className="card">
        <div className="card-header">
          <div>
            <h1 className="page-title">Мои учебные результаты</h1>
            <p className="muted-sm">
              Для каждого задания отображается оценка последней проверенной версии работы.
            </p>
          </div>
          <Link href="/courses" className="btn btn-outline btn-sm">
            ← К моим курсам
          </Link>
        </div>

        <ErrorBanner error={error} onRetry={loadResults} />

        {loading ? (
          <p className="muted">Загрузка личных результатов...</p>
        ) : items.length === 0 ? (
          <p className="muted">
            У вас пока нет заданий по активным зачислениям.
          </p>
        ) : (
          <>
            <h2 className="section-title">Итоги по курсам</h2>
            <div className="table-wrap" style={{ marginBottom: '1.25rem' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Курс</th>
                    <th>Оценено заданий</th>
                    <th>Набрано баллов</th>
                    <th>Максимум по курсу</th>
                  </tr>
                </thead>
                <tbody>
                  {courseTotals.map((ct) => (
                    <tr key={ct.courseId}>
                      <td>
                        <Link href={`/courses/${ct.courseId}`}>
                          <strong>{ct.courseTitle}</strong>
                        </Link>
                      </td>
                      <td>
                        {ct.gradedCount} из {ct.assignmentsCount} шт.
                      </td>
                      <td>
                        <strong>{ct.earnedScore} балл.</strong>
                      </td>
                      <td>{ct.maxPossibleScore} балл.</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h2 className="section-title">Детализация по заданиям</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Курс</th>
                    <th>Задание</th>
                    <th>Срок сдачи</th>
                    <th>Отправлено версий</th>
                    <th>Просрочка</th>
                    <th>Текущий результат</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.assignmentId}>
                      <td>{r.courseCode}</td>
                      <td>
                        <Link href={`/assignments/${r.assignmentId}`}>
                          <strong>{r.assignmentTitle}</strong>
                        </Link>
                      </td>
                      <td>{formatAlmatyDateTime(r.dueAt)}</td>
                      <td>
                        {r.versionsCount} шт.
                        {r.gradedVersionNumber
                          ? ` (учтена v${r.gradedVersionNumber})`
                          : ''}
                      </td>
                      <td>
                        {r.hasLateSubmission ? (
                          <span className="badge badge-danger">Была просрочка</span>
                        ) : (
                          <span className="badge badge-success">Нет</span>
                        )}
                      </td>
                      <td>
                        {r.effectiveScore !== null ? (
                          <strong>
                            {r.effectiveScore} / {r.maxScore} балл.
                          </strong>
                        ) : (
                          <span className="badge badge-neutral">Не оценено</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {total > limit && (
              <div className="pagination-bar">
                <span className="muted-sm">
                  Стр. {page} • Всего заданий: {total}
                </span>
                <div className="btn-row" style={{ marginTop: 0 }}>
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
                    disabled={page * limit >= total}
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
