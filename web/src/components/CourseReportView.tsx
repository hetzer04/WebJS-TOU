'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuthSession } from '@/components/AppShell';
import { ErrorBanner } from '@/components/ErrorBanner';
import {
  ApiClientError,
  apiRequest,
  downloadCourseCsv,
} from '@/lib/api';
import { formatAlmatyDateTime } from '@/lib/format';

interface ReportRow {
  assignmentId: string;
  assignmentTitle: string;
  dueAt: string;
  maxScore: number;
  enrolledStudentsCount: number;
  submittedStudentsCount: number;
  gradedStudentsCount: number;
  completionRatePercent: number;
  totalVersions: number;
  lateVersions: number;
  gradedCount: number;
  totalScore: number;
  averageScore: number;
}

interface CourseReportResponse {
  course: {
    id: string;
    title: string;
    code: string;
    enrolledStudentsCount: number;
  };
  period: {
    from: string;
    to: string;
  };
  items: ReportRow[];
  totals: {
    assignmentsCount: number;
    totalVersions: number;
    lateVersions: number;
    gradedFacts: number;
    totalScore: number;
    overallAverageScore: number;
  };
}

export function CourseReportView({ courseId }: { courseId: string }) {
  const auth = useAuthSession();

  const defaultToDate = new Date(Date.now() + 2 * 24 * 3600_000)
    .toISOString()
    .slice(0, 10);
  const defaultFromDate = new Date(Date.now() - 60 * 24 * 3600_000)
    .toISOString()
    .slice(0, 10);

  const [from, setFrom] = useState(defaultFromDate);
  const [to, setTo] = useState(defaultToDate);
  const [report, setReport] = useState<CourseReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [downloading, setDownloading] = useState(false);

  const loadReport = useCallback(async () => {
    if (!auth.user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      const res = await apiRequest<CourseReportResponse>(
        `/api/v1/courses/${courseId}/report?${qs.toString()}`,
      );
      setReport(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'REPORT_ERROR', 'Ошибка формирования отчета'),
      );
    } finally {
      setLoading(false);
    }
  }, [auth.user, courseId, from, to]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  if (!auth.user) {
    return (
      <section className="card">
        <h1 className="page-title">Отчет курса</h1>
        <p className="muted">Войдите в систему для просмотра отчета курса.</p>
        <Link href="/login" className="btn btn-primary">
          Войти
        </Link>
      </section>
    );
  }

  const handleApplyFilter = (e: FormEvent) => {
    e.preventDefault();
    loadReport();
  };

  const handleCsvExport = async () => {
    if (downloading) return;
    setDownloading(true);
    setError(null);
    try {
      await downloadCourseCsv({ courseId, from, to });
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'CSV_ERROR', 'Не удалось выгрузить CSV'),
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <Link href={`/courses/${courseId}`} className="muted-sm">
            ← Вернуться к карточке курса
          </Link>
          <h1 className="page-title" style={{ marginTop: '0.25rem' }}>
            Отчет курса: сдаваемость, просрочки и средние результаты
          </h1>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={downloading}
          onClick={handleCsvExport}
        >
          {downloading ? 'Выгрузка потока...' : 'Скачать CSV-отчет (поток)'}
        </button>
      </div>

      <p className="muted-sm">
        Сдаваемость и просрочки рассчитываются через MongoDB Aggregation, а сводка средних
        баллов — через отдельный микросервис <code>report-service</code> (период отбора не
        более 90 дней).
      </p>

      <form onSubmit={handleApplyFilter} className="filter-bar">
        <div className="filter-item">
          <label htmlFor="rep-from" className="form-label">
            Начало периода (YYYY-MM-DD)
          </label>
          <input
            id="rep-from"
            type="date"
            className="input"
            required
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="filter-item">
          <label htmlFor="rep-to" className="form-label">
            Конец периода (до 90 дней от начала)
          </label>
          <input
            id="rep-to"
            type="date"
            className="input"
            required
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={loading}>
          Сформировать отчет
        </button>
      </form>

      <ErrorBanner error={error} onRetry={loadReport} />

      {loading ? (
        <p className="muted">Расчет показателей курса...</p>
      ) : (
        report && (
          <>
            <p className="muted-sm">
              <strong>Курс:</strong> {report.course.code} — {report.course.title} •{' '}
              <strong>Активных студентов:</strong>{' '}
              {report.course.enrolledStudentsCount} чел.
            </p>

            {report.items.length === 0 ? (
              <p className="muted">В курсе пока нет заданий.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Задание</th>
                      <th>Дедлайн</th>
                      <th>Сдали студ.</th>
                      <th>Сдаваемость</th>
                      <th>Всего версий</th>
                      <th>Просрочено</th>
                      <th>Оценено раб.</th>
                      <th>Сумма баллов</th>
                      <th>Средний балл</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.items.map((row) => (
                      <tr key={row.assignmentId}>
                        <td>
                          <Link href={`/assignments/${row.assignmentId}`}>
                            <strong>{row.assignmentTitle}</strong>
                          </Link>
                          <div className="muted-sm">Макс. {row.maxScore} балл.</div>
                        </td>
                        <td>{formatAlmatyDateTime(row.dueAt)}</td>
                        <td>
                          {row.submittedStudentsCount} /{' '}
                          {row.enrolledStudentsCount} чел.
                        </td>
                        <td>{row.completionRatePercent}%</td>
                        <td>{row.totalVersions} шт.</td>
                        <td>
                          {row.lateVersions > 0 ? (
                            <span className="badge badge-danger">
                              {row.lateVersions} шт.
                            </span>
                          ) : (
                            '0 шт.'
                          )}
                        </td>
                        <td>{row.gradedCount} чел.</td>
                        <td>{row.totalScore} балл.</td>
                        <td>
                          <strong>{row.averageScore} балл.</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={4}>
                        Итого по курсу ({report.totals.assignmentsCount} заданий)
                      </td>
                      <td>{report.totals.totalVersions} шт.</td>
                      <td>{report.totals.lateVersions} шт.</td>
                      <td>{report.totals.gradedFacts} оц.</td>
                      <td>{report.totals.totalScore} балл.</td>
                      <td>{report.totals.overallAverageScore} балл. (средн.)</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}
